const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function buildHeaders(referer = 'https://picsart.com/', isHtml = false) {
  return {
    'User-Agent': UA,
    Accept: isHtml
      ? 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8'
      : 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    Referer: referer,
    Origin: 'https://picsart.com',
  };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 4200) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal, redirect: 'follow' });
    clearTimeout(timer);
    return res;
  } catch (err) {
    clearTimeout(timer);
    return null;
  }
}

async function fetchJsonSafe(url, referer, timeoutMs = 3800) {
  const res = await fetchWithTimeout(url, { headers: buildHeaders(referer, false) }, timeoutMs);
  if (!res) return { ok: false, status: 0, url, data: null };
  try {
    const text = await res.text();
    const trimmed = text.trim();
    if (!res.ok || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
      return { ok: false, status: res.status, url, data: null };
    }
    const data = JSON.parse(trimmed);
    if (data && data.status === 'error') {
      return { ok: false, status: res.status, url, data: null };
    }
    return { ok: true, status: res.status, url, data };
  } catch {
    return { ok: false, status: res.status, url, data: null };
  }
}

async function fetchHtmlSafe(url, timeoutMs = 4500) {
  const res = await fetchWithTimeout(url, { headers: buildHeaders('https://picsart.com/', true) }, timeoutMs);
  if (!res) return { ok: false, status: 0, html: '' };
  try {
    const html = await res.text();
    return { ok: res.ok, status: res.status, html };
  } catch {
    return { ok: false, status: res.status, html: '' };
  }
}

function extractItemsFromJson(payload) {
  if (Array.isArray(payload)) return payload.filter((x) => x !== null && x !== undefined);
  if (!payload || typeof payload !== 'object') return [];
  const keys = [
    'response',
    'data',
    'items',
    'photos',
    'users',
    'followers',
    'following',
    'followings',
    'likes',
    'posts',
    'works',
    'feed',
    'results',
    'list',
  ];
  for (const k of keys) {
    const val = payload[k];
    if (Array.isArray(val)) return val.filter((x) => x !== null && x !== undefined);
    if (val && typeof val === 'object') {
      for (const sub of keys) {
        if (Array.isArray(val[sub])) return val[sub].filter((x) => x !== null && x !== undefined);
      }
    }
  }
  return [];
}

function deepFindObjects(obj, predicate, out = [], maxItems = 60, depth = 0) {
  if (out.length >= maxItems || depth > 14 || !obj || typeof obj !== 'object') return out;
  if (Array.isArray(obj)) {
    for (const el of obj) {
      if (out.length >= maxItems) break;
      deepFindObjects(el, predicate, out, maxItems, depth + 1);
    }
    return out;
  }
  if (predicate(obj)) {
    out.push(obj);
    return out;
  }
  for (const val of Object.values(obj)) {
    if (out.length >= maxItems) break;
    deepFindObjects(val, predicate, out, maxItems, depth + 1);
  }
  return out;
}

function extractEmbeddedJsonFromHtml(html) {
  const blobs = [];
  if (!html) return blobs;

  const nextMatch = html.match(/<script[^>]+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
  if (nextMatch && nextMatch[1]) {
    try {
      blobs.push(JSON.parse(nextMatch[1]));
    } catch {}
  }

  const rscRegex = /self\.__next_f\.push\(\[\d+,"([\s\S]*?)"\]\)/g;
  let m;
  let count = 0;
  while ((m = rscRegex.exec(html)) !== null && count < 40) {
    count++;
    try {
      const unescaped = JSON.parse(`"${m[1]}"`);
      const jsonStart = unescaped.indexOf('{');
      const arrStart = unescaped.indexOf('[');
      const start =
        jsonStart !== -1 && (arrStart === -1 || jsonStart < arrStart) ? jsonStart : arrStart;
      if (start !== -1) {
        const candidate = unescaped.slice(start);
        try {
          blobs.push(JSON.parse(candidate));
        } catch {}
      }
    } catch {}
  }

  return blobs;
}

function extractCdnPhotosFromHtml(html, fallbackAuthor, prefix) {
  if (!html) return [];
  const results = [];
  const seen = new Set();

  const regex = /https:\/\/cdn\d*\.picsart\.com\/([0-9a-zA-Z_-]{8,})\.(jpg|jpeg|png|webp)/gi;
  let m;
  while ((m = regex.exec(html)) !== null && results.length < 36) {
    const fullUrl = m[0];
    const idPart = m[1];
    if (seen.has(fullUrl)) continue;
    if (/avatar|logo|icon|badge|banner|sticker_pack|default/i.test(fullUrl)) continue;
    if (fallbackAuthor && fallbackAuthor.avatar && fallbackAuthor.avatar.includes(idPart)) continue;
    seen.add(fullUrl);

    results.push({
      id: `${prefix}_cdn_${idPart}`,
      picsumId: idPart,
      url: fullUrl,
      thumbUrl: `${fullUrl}?type=webp&to=min&r=420`,
      title: `صورة من @${fallbackAuthor ? fallbackAuthor.username : 'picsart'}`,
      tags: [],
      res: 'HD',
      likesCount: 0,
      date: 'منشور عام',
      authorUsername: fallbackAuthor ? fallbackAuthor.username : 'picsart',
      authorName: fallbackAuthor ? fallbackAuthor.displayName : 'Picsart',
      authorAvatar: fallbackAuthor ? fallbackAuthor.avatar : '',
    });
  }
  return results;
}

function pickBestImageUrl(item) {
  const candidates = [
    item.url,
    item.image_url,
    item.src,
    item.photo,
    item.original_url,
    item.media_url,
    typeof item.cover === 'string' ? item.cover : '',
    typeof item.image === 'string' ? item.image : '',
  ];
  for (const nestedKey of ['image', 'media', 'data', 'cover', 'thumbnails']) {
    const nested = item[nestedKey];
    if (nested && typeof nested === 'object') {
      candidates.push(nested.url, nested.src, nested.original, nested.large, nested.medium);
    }
  }
  let fullUrl = '';
  for (const c of candidates) {
    if (typeof c === 'string' && c.startsWith('http')) {
      fullUrl = c;
      break;
    }
  }
  let thumbUrl = item.thumbnail || item.thumb_url || item.preview || fullUrl;
  if (typeof thumbUrl !== 'string' || !thumbUrl.startsWith('http')) thumbUrl = fullUrl;
  if (fullUrl && fullUrl.includes('picsart.com') && !thumbUrl.includes('?type=')) {
    thumbUrl = `${fullUrl}?type=webp&to=min&r=420`;
  }
  return { fullUrl, thumbUrl };
}

function normalizePhoto(item, fallbackAuthor, prefix, idx) {
  if (!item || typeof item !== 'object') return null;
  const { fullUrl, thumbUrl } = pickBestImageUrl(item);
  if (!fullUrl) return null;

  const authorObj =
    (item.user && typeof item.user === 'object' && item.user) ||
    (item.owner && typeof item.owner === 'object' && item.owner) ||
    (item.author && typeof item.author === 'object' && item.author) ||
    {};
  const fb = fallbackAuthor || {};

  const authorUsername = String(
    authorObj.username || item.username || fb.username || 'unknown'
  ).toLowerCase();
  const authorName = String(
    authorObj.name || authorObj.full_name || authorObj.display_name || authorUsername || fb.displayName || 'مستخدم بكس ارت'
  );
  const authorAvatar = String(
    authorObj.photo || authorObj.avatar || authorObj.profile_photo || fb.avatar || ''
  );

  const photoId = String(item.id || item.photo_id || `${idx}_${fullUrl.slice(-10).replace(/[^a-zA-Z0-9]/g, '')}`);
  const w = item.width || item.w;
  const h = item.height || item.h;
  const resStr = w && h ? `${w}×${h}` : 'HD';

  const rawTags = Array.isArray(item.tags) ? item.tags : Array.isArray(item.hashtags) ? item.hashtags : [];
  const tags = rawTags
    .slice(0, 6)
    .map((t) => (typeof t === 'string' ? t.replace(/^#/, '') : t && t.name ? String(t.name).replace(/^#/, '') : ''))
    .filter(Boolean);

  const rawTitle = item.title || item.description || item.caption || `صورة من @${authorUsername}`;
  const title = String(rawTitle).trim().slice(0, 110) || `صورة من @${authorUsername}`;
  const created = String(item.created || item.created_at || '');
  const dateLabel = created.length >= 10 ? created.slice(0, 10) : 'منشور عام';

  return {
    id: `${prefix}_${photoId}`,
    picsumId: photoId,
    url: fullUrl,
    thumbUrl,
    title,
    tags,
    res: resStr,
    likesCount: Number(item.likes_count || item.likes || item.like_count || 0),
    date: dateLabel,
    authorUsername,
    authorName,
    authorAvatar,
  };
}

function normalizeUserSummary(item) {
  if (typeof item === 'string' && item.trim()) {
    const uname = item.trim().toLowerCase();
    return {
      id: '',
      username: uname,
      displayName: uname,
      avatar: '',
      verified: false,
      totalPostsCount: 0,
      followersCount: 0,
      followingCount: 0,
      previewPhotos: [],
    };
  }
  if (!item || typeof item !== 'object') return null;
  const u = item.user && typeof item.user === 'object' ? item.user : item;
  const rawUname = u.username || u.user_name || u.name;
  const rawId = u.id || u.user_id;
  if (!rawUname && !rawId) return null;
  const uname = String(rawUname || rawId).toLowerCase();
  return {
    id: String(rawId || ''),
    username: uname,
    displayName: String(u.name || u.full_name || uname),
    avatar: String(u.photo || u.avatar || u.profile_photo || ''),
    verified: Boolean(u.is_verified || u.verified),
    totalPostsCount: Number(u.photos_count || u.posts_count || u.uploads_count || 0),
    followersCount: Number(u.followers_count || u.followers || 0),
    followingCount: Number(u.following_count || u.following || 0),
    previewPhotos: [],
  };
}

async function handleProfileAction(username) {
  const debug = { steps: [] };
  const referer = `https://picsart.com/u/${username}`;

  const [userRes, profileHtmlRes] = await Promise.all([
    fetchJsonSafe(`https://api.picsart.com/users/show/${username}.json`, referer, 4000),
    fetchHtmlSafe(referer, 4500),
  ]);

  debug.steps.push(`users/show: ${userRes.status}`);
  debug.steps.push(`profile HTML: ${profileHtmlRes.status}`);

  let userObj = null;
  if (userRes.ok && userRes.data) {
    const cand = userRes.data.response && typeof userRes.data.response === 'object' ? userRes.data.response : userRes.data;
    if (cand && (cand.username || cand.id || cand.user_id)) userObj = cand;
  }

  const profileEmbedded = extractEmbeddedJsonFromHtml(profileHtmlRes.html);
  if (!userObj && profileEmbedded.length) {
    for (const blob of profileEmbedded) {
      const found = deepFindObjects(
        blob,
        (o) => typeof o.username === 'string' && ('followers_count' in o || 'photos_count' in o),
        [],
        5
      );
      userObj = found.find((u) => u.username.toLowerCase() === username) || found[0] || null;
      if (userObj) break;
    }
  }

  if (!userObj) {
    return {
      statusCode: 404,
      body: {
        error: `تعذر العثور على الحساب @${username} (تأكد من صحة الاسم وأن الحساب عام).`,
        debug,
      },
    };
  }

  const cover = userObj.cover_photo || userObj.cover || '';
  const profileInfo = {
    userId: String(userObj.id || userObj.user_id || ''),
    username: String(userObj.username || username).toLowerCase(),
    displayName: String(userObj.name || userObj.full_name || username),
    avatar: String(userObj.photo || userObj.avatar || ''),
    coverGradient:
      typeof cover === 'string' && cover.startsWith('http')
        ? `url('${cover}') center/cover no-repeat`
        : 'linear-gradient(135deg, #FF2E93 0%, #7C3AED 55%, #0EA5E9 100%)',
    verified: Boolean(userObj.is_verified || userObj.verified),
    bio: String(userObj.bio || userObj.description || `حساب عام على Picsart (@${username})`),
    totalPostsCount: Number(userObj.photos_count || userObj.posts_count || 0),
    followersCount: Number(userObj.followers_count || 0),
    followingCount: Number(userObj.following_count || 0),
    posts: [],
    likedPosts: [],
    followers: [],
    following: [],
    isLive: true,
  };

  const uid = profileInfo.userId;

  const postUrls = uid
    ? [
        `https://api.picsart.com/v2/users/posts/show/${uid}?types=photo,video&limit=60`,
        `https://api.picsart.com/v2/users/posts/show/${uid}?types=photo&limit=60`,
        `https://api.picsart.com/photos/show/user/${uid}.json?offset=0&limit=60`,
      ]
    : [`https://api.picsart.com/v2/users/posts/show/${username}?types=photo,video&limit=60`];

  const likeUrls = uid
    ? [
        `https://api.picsart.com/photos/likes/show/${uid}.json?offset=0`,
        `https://api.picsart.com/photos/liked/show/${uid}.json?offset=0`,
        `https://api.picsart.com/users/likes/show/${uid}.json?offset=0`,
        `https://api.picsart.com/liked/show/${uid}.json?offset=0`,
        `https://api.picsart.com/favorites/show/${uid}.json?offset=0`,
        `https://api.picsart.com/likes/show/${uid}.json?offset=0`,
        `https://api.picsart.com/v2/users/likes/show/${uid}?types=photo,video&limit=60`,
      ]
    : [`https://api.picsart.com/photos/likes/show/${username}.json?offset=0`];

  const [postResponses, likeResponses] = await Promise.all([
    Promise.all(postUrls.map((u) => fetchJsonSafe(u, referer, 4000))),
    Promise.all(likeUrls.map((u) => fetchJsonSafe(u, `${referer}/likes`, 4000))),
  ]);

  debug.steps.push(`posts APIs: ${postResponses.map((r) => r.status).join(',')}`);
  debug.steps.push(`likes APIs: ${likeResponses.map((r) => r.status).join(',')}`);

  let rawPosts = [];
  for (const r of postResponses) {
    if (r.ok && r.data) {
      const items = extractItemsFromJson(r.data);
      if (items.length) {
        rawPosts = items;
        break;
      }
    }
  }

  const seenPostUrls = new Set();
  rawPosts.slice(0, 60).forEach((item, idx) => {
    const norm = normalizePhoto(item, profileInfo, `${username}_post`, idx);
    if (norm && !seenPostUrls.has(norm.url)) {
      seenPostUrls.add(norm.url);
      profileInfo.posts.push(norm);
    }
  });

  let rawLikes = [];
  for (const r of likeResponses) {
    if (r.ok && r.data) {
      const items = extractItemsFromJson(r.data);
      if (items.length) {
        rawLikes = items;
        break;
      }
    }
  }

  const seenLikeIds = new Set();
  rawLikes.slice(0, 60).forEach((item, idx) => {
    const norm = normalizePhoto(item, null, `liked_${username}`, idx);
    if (norm && !seenLikeIds.has(norm.id)) {
      seenLikeIds.add(norm.id);
      profileInfo.likedPosts.push(norm);
    }
  });

  profileInfo.debug = debug;
  return { statusCode: 200, body: profileInfo };
}

async function handlePeopleAction(username, kind, uidParam) {
  const debug = { steps: [] };
  const referer = `https://picsart.com/u/${username}/${kind}`;
  let uid = uidParam || '';

  if (!uid) {
    const uRes = await fetchJsonSafe(`https://api.picsart.com/users/show/${username}.json`, referer, 3200);
    if (uRes.ok && uRes.data) {
      const cand = uRes.data.response || uRes.data;
      uid = String(cand.id || cand.user_id || '');
    }
  }

  const baseEndpoints = uid
    ? kind === 'following'
      ? [
          `https://api.picsart.com/following/show/${uid}.json`,
          `https://api.picsart.com/followings/show/${uid}.json`,
          `https://api.picsart.com/users/following/show/${uid}.json`,
        ]
      : [
          `https://api.picsart.com/followers/show/${uid}.json`,
          `https://api.picsart.com/users/followers/show/${uid}.json`,
        ]
    : [`https://api.picsart.com/${kind}/show/${username}.json`];

  const apiResponses = await Promise.all(
    baseEndpoints.map((base) => fetchJsonSafe(`${base}?offset=0&limit=30`, referer, 3600))
  );

  debug.steps.push(`people APIs: ${apiResponses.map((r) => r.status).join(',')}`);

  let rawPeople = [];
  let workingBase = '';
  for (let i = 0; i < apiResponses.length; i++) {
    const r = apiResponses[i];
    if (r.ok && r.data) {
      const items = extractItemsFromJson(r.data);
      if (items.length) {
        rawPeople = [...items];
        workingBase = baseEndpoints[i];
        break;
      }
    }
  }

  // جلب الصفحات التالية تلقائياً لو الصفحة الأولى رجعت أقل من 30 متابع
  if (workingBase && rawPeople.length > 0 && rawPeople.length < 30) {
    const pageSize = rawPeople.length;
    const nextOffsets = [pageSize, pageSize * 2].filter((off) => off < 30);
    const extraPages = await Promise.all(
      nextOffsets.map((off) => fetchJsonSafe(`${workingBase}?offset=${off}&limit=30`, referer, 3000))
    );
    for (const page of extraPages) {
      if (page.ok && page.data) {
        const more = extractItemsFromJson(page.data);
        if (more.length) rawPeople.push(...more);
      }
    }
  }

  const summaries = [];
  const seen = new Set();
  for (const raw of rawPeople) {
    const u = normalizeUserSummary(raw);
    if (u && u.username !== username && !seen.has(u.username)) {
      seen.add(u.username);
      summaries.push(u);
    }
    if (summaries.length >= 30) break;
  }

  const enriched = await Promise.all(
    summaries.map(async (person) => {
      let fullPerson = { ...person };

      if (!fullPerson.avatar || !fullPerson.id || fullPerson.totalPostsCount === 0) {
        const lookupKey = fullPerson.username || fullPerson.id;
        const infoRes = await fetchJsonSafe(
          `https://api.picsart.com/users/show/${lookupKey}.json`,
          `https://picsart.com/u/${lookupKey}`,
          2600
        );
        if (infoRes.ok && infoRes.data) {
          const u = infoRes.data.response && typeof infoRes.data.response === 'object' ? infoRes.data.response : infoRes.data;
          if (u && typeof u === 'object') {
            fullPerson.id = String(u.id || u.user_id || fullPerson.id || '');
            fullPerson.username = String(u.username || fullPerson.username).toLowerCase();
            fullPerson.displayName = String(u.name || u.full_name || fullPerson.displayName);
            fullPerson.avatar = String(u.photo || u.avatar || fullPerson.avatar || '');
            fullPerson.verified = Boolean(u.is_verified || u.verified || fullPerson.verified);
            fullPerson.totalPostsCount = Number(u.photos_count || u.posts_count || fullPerson.totalPostsCount || 0);
            fullPerson.followersCount = Number(u.followers_count || fullPerson.followersCount || 0);
            fullPerson.followingCount = Number(u.following_count || fullPerson.followingCount || 0);
          }
        }
      }

      let previews = [];
      if (fullPerson.id && fullPerson.totalPostsCount > 0) {
        const pRes = await fetchJsonSafe(
          `https://api.picsart.com/v2/users/posts/show/${fullPerson.id}?types=photo,video&limit=5`,
          `https://picsart.com/u/${fullPerson.username}`,
          2800
        );
        if (pRes.ok && pRes.data) {
          const rawPhotos = extractItemsFromJson(pRes.data);
          rawPhotos.slice(0, 5).forEach((item, idx) => {
            const norm = normalizePhoto(item, fullPerson, `${fullPerson.username}_prev`, idx);
            if (norm) previews.push(norm);
          });
        }
      }

      return {
        ...fullPerson,
        totalPostsCount: Math.max(fullPerson.totalPostsCount, previews.length),
        previewPhotos: previews,
      };
    })
  );

  return { statusCode: 200, body: { items: enriched, debug } };
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');

  if (req.method === 'OPTIONS') return res.status(200).end();

  if (req.query.health === '1') {
    return res.status(200).json({ ok: true, provider: 'vercel', version: '2.3' });
  }
    }
  }

  if (!rawPosts.length && profileEmbedded.length) {
    for (const blob of profileEmbedded) {
      const found = deepFindObjects(
        blob,
        (o) => typeof o.url === 'string' && o.url.includes('picsart.com') && ('id' in o || 'width' in o),
        [],
        36
      );
      if (found.length) {
        rawPosts = found;
        break;
      }
    }
  }

  const seenPostUrls = new Set();
  rawPosts.slice(0, 36).forEach((item, idx) => {
    const norm = normalizePhoto(item, profileInfo, `${username}_post`, idx);
    if (norm && !seenPostUrls.has(norm.url)) {
      seenPostUrls.add(norm.url);
      profileInfo.posts.push(norm);
    }
  });

  if (!profileInfo.posts.length && profileHtmlRes.html) {
    profileInfo.posts = extractCdnPhotosFromHtml(profileHtmlRes.html, profileInfo, `${username}_post`);
  }

  let rawLikes = [];
  for (const r of likeResponses) {
    if (r.ok && r.data) {
      const items = extractItemsFromJson(r.data);
      if (items.length) {
        rawLikes = items;
        break;
      }
    }
  }

  if (!rawLikes.length && likesHtmlRes.html) {
    const likesEmbedded = extractEmbeddedJsonFromHtml(likesHtmlRes.html);
    for (const blob of likesEmbedded) {
      const found = deepFindObjects(
        blob,
        (o) => typeof o.url === 'string' && o.url.includes('picsart.com') && ('user' in o || 'id' in o),
        [],
        60
      );
      if (found.length) {
        rawLikes = found;
        break;
      }
    }
  }

  const seenLikeIds = new Set();
  rawLikes.slice(0, 60).forEach((item, idx) => {
    const norm = normalizePhoto(item, null, `liked_${username}`, idx);
    if (norm && !seenLikeIds.has(norm.id)) {
      seenLikeIds.add(norm.id);
      profileInfo.likedPosts.push(norm);
    }
  });

  if (!profileInfo.likedPosts.length && likesHtmlRes.html) {
    profileInfo.likedPosts = extractCdnPhotosFromHtml(likesHtmlRes.html, null, `liked_${username}`);
  }

  profileInfo.debug = debug;
  return { statusCode: 200, body: profileInfo };
}

async function handlePeopleAction(username, kind, uidParam) {
  const debug = { steps: [] };
  const referer = `https://picsart.com/u/${username}/${kind}`;
  let uid = uidParam || '';

  if (!uid) {
    const uRes = await fetchJsonSafe(`https://api.picsart.com/users/show/${username}.json`, referer, 3200);
    if (uRes.ok && uRes.data) {
      const cand = uRes.data.response || uRes.data;
      uid = String(cand.id || cand.user_id || '');
    }
  }

  const endpoints = uid
    ? kind === 'following'
      ? [
          `https://api.picsart.com/following/show/${uid}.json?offset=0`,
          `https://api.picsart.com/followings/show/${uid}.json?offset=0`,
          `https://api.picsart.com/users/following/show/${uid}.json?offset=0`,
          `https://api.picsart.com/users/following/${uid}.json?offset=0`,
        ]
      : [
          `https://api.picsart.com/followers/show/${uid}.json?offset=0`,
          `https://api.picsart.com/followers/show/${uid}.json?offset=0&limit=16`,
          `https://api.picsart.com/users/followers/show/${uid}.json?offset=0`,
          `https://api.picsart.com/users/followers/${uid}.json?offset=0`,
        ]
    : [`https://api.picsart.com/${kind}/show/${username}.json?offset=0`];

  const [apiResponses, htmlRes] = await Promise.all([
    Promise.all(endpoints.map((u) => fetchJsonSafe(u, referer, 3500))),
    fetchHtmlSafe(referer, 4000),
  ]);

  debug.steps.push(`people APIs: ${apiResponses.map((r) => r.status).join(',')}`);
  debug.steps.push(`people HTML: ${htmlRes.status}`);

  let rawPeople = [];
  for (const r of apiResponses) {
    if (r.ok && r.data) {
      const items = extractItemsFromJson(r.data);
      if (items.length) {
        rawPeople = items;
        break;
      }
    }
  }

  if (!rawPeople.length && htmlRes.html) {
    const embedded = extractEmbeddedJsonFromHtml(htmlRes.html);
    for (const blob of embedded) {
      const found = deepFindObjects(
        blob,
        (o) => typeof o.username === 'string' && o.username.toLowerCase() !== username && ('photo' in o || 'id' in o),
        [],
        16
      );
      if (found.length) {
        rawPeople = found;
        break;
      }
    }
  }

  const summaries = [];
  const seen = new Set();
  for (const raw of rawPeople) {
    const u = normalizeUserSummary(raw);
    if (u && u.username !== username && !seen.has(u.username)) {
      seen.add(u.username);
      summaries.push(u);
    }
    if (summaries.length >= 10) break;
  }

  const enriched = await Promise.all(
    summaries.map(async (person) => {
      let fullPerson = { ...person };

      if (!fullPerson.avatar || !fullPerson.id || fullPerson.totalPostsCount === 0) {
        const lookupKey = fullPerson.username || fullPerson.id;
        const infoRes = await fetchJsonSafe(
          `https://api.picsart.com/users/show/${lookupKey}.json`,
          `https://picsart.com/u/${lookupKey}`,
          2800
        );
        if (infoRes.ok && infoRes.data) {
          const u = infoRes.data.response && typeof infoRes.data.response === 'object' ? infoRes.data.response : infoRes.data;
          if (u && typeof u === 'object') {
            fullPerson.id = String(u.id || u.user_id || fullPerson.id || '');
            fullPerson.username = String(u.username || fullPerson.username).toLowerCase();
            fullPerson.displayName = String(u.name || u.full_name || fullPerson.displayName);
            fullPerson.avatar = String(u.photo || u.avatar || fullPerson.avatar || '');
            fullPerson.verified = Boolean(u.is_verified || u.verified || fullPerson.verified);
            fullPerson.totalPostsCount = Number(u.photos_count || u.posts_count || fullPerson.totalPostsCount || 0);
            fullPerson.followersCount = Number(u.followers_count || fullPerson.followersCount || 0);
            fullPerson.followingCount = Number(u.following_count || fullPerson.followingCount || 0);
          }
        }
      }

      const pUrls = fullPerson.id
        ? [
            `https://api.picsart.com/photos/show/user/${fullPerson.id}.json?offset=0&limit=5`,
            `https://api.picsart.com/photos/show/${fullPerson.id}.json?offset=0&limit=5`,
            `https://api.picsart.com/photos/user/${fullPerson.id}.json?offset=0&limit=5`,
          ]
        : [`https://api.picsart.com/photos/show/user/${fullPerson.username}.json?offset=0&limit=5`];

      const pResults = await Promise.all(
        pUrls.map((u) => fetchJsonSafe(u, `https://picsart.com/u/${fullPerson.username}`, 3000))
      );
      let rawPhotos = [];
      for (const pr of pResults) {
        if (pr.ok && pr.data) {
          const items = extractItemsFromJson(pr.data);
          if (items.length) {
            rawPhotos = items;
            break;
          }
        }
      }
      const previews = [];
      rawPhotos.slice(0, 5).forEach((item, idx) => {
        const norm = normalizePhoto(item, fullPerson, `${fullPerson.username}_prev`, idx);
        if (norm) previews.push(norm);
      });
      return {
        ...fullPerson,
        totalPostsCount: Math.max(fullPerson.totalPostsCount, previews.length),
        previewPhotos: previews,
      };
    })
  );

  return { statusCode: 200, body: { items: enriched, debug } };
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');

  if (req.method === 'OPTIONS') return res.status(200).end();

  if (req.query.health === '1') {
    return res.status(200).json({ ok: true, provider: 'vercel', version: '2.2' });
  }

  const action = String(req.query.action || '').toLowerCase();

  if (action === 'profile') {
    const username = String(req.query.username || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    if (!username) return res.status(400).json({ error: 'اسم المستخدم غير صالح' });
    res.setHeader('Cache-Control', 'public, s-maxage=90, stale-while-revalidate=180');
    const out = await handleProfileAction(username);
    return res.status(out.statusCode).json(out.body);
  }

  if (action === 'people') {
    const username = String(req.query.username || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    const kind = req.query.kind === 'following' ? 'following' : 'followers';
    const uid = String(req.query.uid || '').trim();
    if (!username) return res.status(400).json({ error: 'اسم المستخدم غير صالح' });
    res.setHeader('Cache-Control', 'public, s-maxage=90, stale-while-revalidate=180');
    const out = await handlePeopleAction(username, kind, uid);
    return res.status(out.statusCode).json(out.body);
  }

  const targetUrl = req.query.url;
  if (!targetUrl || typeof targetUrl !== 'string') {
    return res.status(400).json({ error: 'Missing url or action parameter' });
  }

  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return res.status(400).json({ error: 'Invalid URL' });
  }

  const host = parsed.hostname.toLowerCase();
  const allowed =
    host === 'picsart.com' ||
    host.endsWith('.picsart.com') ||
    host.endsWith('.picsart.io') ||
    host.endsWith('.ftcdn.net');

  if (!allowed) return res.status(403).json({ error: 'Only Picsart URLs are allowed' });

  try {
    const isBinary = req.query.binary === '1';
    const upstream = await fetchWithTimeout(
      targetUrl,
      {
        headers: {
          'User-Agent': UA,
          Accept: isBinary
            ? 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8'
            : 'application/json, text/html, */*',
          Referer: 'https://picsart.com/',
        },
      },
      7500
    );

    if (!upstream) return res.status(504).json({ error: 'Upstream timeout' });
    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    const arrayBuffer = await upstream.arrayBuffer();
    return res.status(upstream.status).send(Buffer.from(arrayBuffer));
  } catch (err) {
    return res.status(502).json({ error: 'Upstream fetch failed', details: String(err) });
  }
};