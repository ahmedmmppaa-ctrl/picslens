const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function buildHeaders(referer = 'https://picsart.com/') {
  return {
    'User-Agent': UA,
    Accept: 'application/json, text/plain, */*',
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
  const res = await fetchWithTimeout(url, { headers: buildHeaders(referer) }, timeoutMs);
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

function extractNextCursor(payload) {
  if (!payload || typeof payload !== 'object') return '';
  const direct = payload.next_cursor || payload.cursor || payload.nextCursor || '';
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  for (const key of ['metadata', 'meta', 'pagination', 'response', 'data']) {
    const obj = payload[key];
    if (obj && typeof obj === 'object') {
      const c = obj.next_cursor || obj.cursor || obj.nextCursor || '';
      if (typeof c === 'string' && c.trim()) return c.trim();
    }
  }
  return '';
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
    authorObj.name ||
      authorObj.full_name ||
      authorObj.display_name ||
      authorUsername ||
      fb.displayName ||
      'مستخدم بكس ارت'
  );
  const authorAvatar = String(
    authorObj.photo || authorObj.avatar || authorObj.profile_photo || fb.avatar || ''
  );

  const photoId = String(
    item.id || item.photo_id || `${idx}_${fullUrl.slice(-10).replace(/[^a-zA-Z0-9]/g, '')}`
  );
  const w = item.width || item.w;
  const h = item.height || item.h;
  const resStr = w && h ? `${w}×${h}` : 'HD';

  const rawTags = Array.isArray(item.tags)
    ? item.tags
    : Array.isArray(item.hashtags)
      ? item.hashtags
      : [];
  const tags = rawTags
    .slice(0, 6)
    .map((t) =>
      typeof t === 'string' ? t.replace(/^#/, '') : t && t.name ? String(t.name).replace(/^#/, '') : ''
    )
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

  const userRes = await fetchJsonSafe(`https://api.picsart.com/users/show/${username}.json`, referer, 4000);
  debug.steps.push(`users/show: ${userRes.status}`);

  let userObj = null;
  if (userRes.ok && userRes.data) {
    const cand =
      userRes.data.response && typeof userRes.data.response === 'object'
        ? userRes.data.response
        : userRes.data;
    if (cand && (cand.username || cand.id || cand.user_id)) userObj = cand;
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
  let postsCursor = '';
  for (const r of postResponses) {
    if (r.ok && r.data) {
      const items = extractItemsFromJson(r.data);
      if (items.length) {
        rawPosts = items;
        postsCursor = extractNextCursor(r.data);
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

  profileInfo.pagination = {
    postsCursor,
    postsOffset: rawPosts.length,
    postsHasMore: Boolean(postsCursor) || (rawPosts.length >= 20 && profileInfo.posts.length < profileInfo.totalPostsCount),
    likesOffset: rawLikes.length,
    likesHasMore: rawLikes.length >= 15,
  };

  profileInfo.debug = debug;
  return { statusCode: 200, body: profileInfo };
}

async function handlePostsPageAction(username, uidParam, cursorParam, offsetParam) {
  const referer = `https://picsart.com/u/${username}`;
  const uid = uidParam || username;
  const cursor = String(cursorParam || '').trim();
  const offset = Math.max(0, Number(offsetParam) || 0);

  const urls = [];
  if (cursor) {
    urls.push(
      `https://api.picsart.com/v2/users/posts/show/${uid}?types=photo,video&limit=60&cursor=${encodeURIComponent(cursor)}`,
      `https://api.picsart.com/v2/users/posts/show/${uid}?types=photo&limit=60&cursor=${encodeURIComponent(cursor)}`
    );
  } else {
    urls.push(
      `https://api.picsart.com/v2/users/posts/show/${uid}?types=photo,video&limit=60&offset=${offset}`,
      `https://api.picsart.com/photos/show/user/${uid}.json?offset=${offset}&limit=60`
    );
  }

  const responses = await Promise.all(urls.map((u) => fetchJsonSafe(u, referer, 4200)));
  let rawPosts = [];
  let nextCursor = '';
  for (const r of responses) {
    if (r.ok && r.data) {
      const items = extractItemsFromJson(r.data);
      if (items.length) {
        rawPosts = items;
        nextCursor = extractNextCursor(r.data);
        break;
      }
    }
  }

  const fallbackAuthor = { username, displayName: username, avatar: '' };
  const items = [];
  const seen = new Set();
  rawPosts.forEach((item, idx) => {
    const norm = normalizePhoto(item, fallbackAuthor, `${username}_post`, offset + idx);
    if (norm && !seen.has(norm.url)) {
      seen.add(norm.url);
      items.push(norm);
    }
  });

  return {
    statusCode: 200,
    body: {
      items,
      nextCursor,
      nextOffset: offset + rawPosts.length,
      hasMore: Boolean(nextCursor) || rawPosts.length >= 20,
    },
  };
}

async function handleLikesPageAction(username, uidParam, offsetParam) {
  const referer = `https://picsart.com/u/${username}/likes`;
  const uid = uidParam || username;
  const offset = Math.max(0, Number(offsetParam) || 0);

  const likeUrls = [
    `https://api.picsart.com/photos/likes/show/${uid}.json?offset=${offset}`,
    `https://api.picsart.com/photos/liked/show/${uid}.json?offset=${offset}`,
    `https://api.picsart.com/users/likes/show/${uid}.json?offset=${offset}`,
    `https://api.picsart.com/liked/show/${uid}.json?offset=${offset}`,
    `https://api.picsart.com/favorites/show/${uid}.json?offset=${offset}`,
    `https://api.picsart.com/likes/show/${uid}.json?offset=${offset}`,
    `https://api.picsart.com/v2/users/likes/show/${uid}?types=photo,video&limit=60&offset=${offset}`,
  ];

  const responses = await Promise.all(likeUrls.map((u) => fetchJsonSafe(u, referer, 4200)));
  let rawLikes = [];
  for (const r of responses) {
    if (r.ok && r.data) {
      const items = extractItemsFromJson(r.data);
      if (items.length) {
        rawLikes = items;
        break;
      }
    }
  }

  const items = [];
  const seen = new Set();
  rawLikes.forEach((item, idx) => {
    const norm = normalizePhoto(item, null, `liked_${username}`, offset + idx);
    if (norm && !seen.has(norm.id)) {
      seen.add(norm.id);
      items.push(norm);
    }
  });

  return {
    statusCode: 200,
    body: {
      items,
      nextOffset: offset + rawLikes.length,
      hasMore: rawLikes.length >= 15,
    },
  };
}

async function handlePeopleAction(username, kind, uidParam, offsetParam = 0) {
  const debug = { steps: [] };
  const referer = `https://picsart.com/u/${username}/${kind}`;
  const startOffset = Math.max(0, Number(offsetParam) || 0);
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
    baseEndpoints.map((base) => fetchJsonSafe(`${base}?offset=${startOffset}&limit=20`, referer, 3600))
  );

  debug.steps.push(`people APIs (offset ${startOffset}): ${apiResponses.map((r) => r.status).join(',')}`);

  let rawPeople = [];
  let workingBase = '';
  let firstBatchLen = 0;
  for (let i = 0; i < apiResponses.length; i++) {
    const r = apiResponses[i];
    if (r.ok && r.data) {
      const items = extractItemsFromJson(r.data);
      if (items.length) {
        rawPeople = [...items];
        firstBatchLen = items.length;
        workingBase = baseEndpoints[i];
        break;
      }
    }
  }

  let reachedEnd = firstBatchLen === 0;
  if (workingBase && firstBatchLen > 0 && firstBatchLen < 20) {
    const secondPage = await fetchJsonSafe(
      `${workingBase}?offset=${startOffset + firstBatchLen}&limit=20`,
      referer,
      3000
    );
    if (secondPage.ok && secondPage.data) {
      const more = extractItemsFromJson(secondPage.data);
      if (more.length) rawPeople.push(...more);
      else reachedEnd = true;
    } else {
      reachedEnd = true;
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
    if (summaries.length >= 20) break;
  }

  const enriched = [];
  for (let i = 0; i < summaries.length; i += 10) {
    const batch = summaries.slice(i, i + 10);
    const batchResults = await Promise.all(
      batch.map(async (person) => {
        const fullPerson = { ...person };

        if (!fullPerson.avatar || !fullPerson.id || fullPerson.totalPostsCount === 0) {
          const lookupKey = fullPerson.username || fullPerson.id;
          const infoRes = await fetchJsonSafe(
            `https://api.picsart.com/users/show/${lookupKey}.json`,
            `https://picsart.com/u/${lookupKey}`,
            2600
          );
          if (infoRes.ok && infoRes.data) {
            const u =
              infoRes.data.response && typeof infoRes.data.response === 'object'
                ? infoRes.data.response
                : infoRes.data;
            if (u && typeof u === 'object') {
              fullPerson.id = String(u.id || u.user_id || fullPerson.id || '');
              fullPerson.username = String(u.username || fullPerson.username).toLowerCase();
              fullPerson.displayName = String(u.name || u.full_name || fullPerson.displayName);
              fullPerson.avatar = String(u.photo || u.avatar || fullPerson.avatar || '');
              fullPerson.verified = Boolean(u.is_verified || u.verified || fullPerson.verified);
              fullPerson.totalPostsCount = Number(
                u.photos_count || u.posts_count || fullPerson.totalPostsCount || 0
              );
              fullPerson.followersCount = Number(u.followers_count || fullPerson.followersCount || 0);
              fullPerson.followingCount = Number(u.following_count || fullPerson.followingCount || 0);
            }
          }
        }

        const previews = [];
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
    enriched.push(...batchResults);
  }

  return {
    statusCode: 200,
    body: {
      items: enriched,
      nextOffset: startOffset + rawPeople.length,
      hasMore: !reachedEnd && rawPeople.length > 0,
      debug,
    },
  };
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');

  if (req.method === 'OPTIONS') return res.status(200).end();

  if (req.query.health === '1') {
    return res.status(200).json({ ok: true, provider: 'vercel', version: '2.5' });
  }

  const action = String(req.query.action || '').toLowerCase();

  if (action === 'profile') {
    const username = String(req.query.username || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '');
    if (!username) return res.status(400).json({ error: 'اسم المستخدم غير صالح' });
    res.setHeader('Cache-Control', 'public, s-maxage=90, stale-while-revalidate=180');
    const out = await handleProfileAction(username);
    return res.status(out.statusCode).json(out.body);
  }

  if (action === 'posts') {
    const username = String(req.query.username || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '');
    const uid = String(req.query.uid || '').trim();
    const cursor = String(req.query.cursor || '').trim();
    const offset = Number(req.query.offset) || 0;
    if (!username) return res.status(400).json({ error: 'اسم المستخدم غير صالح' });
    res.setHeader('Cache-Control', 'public, s-maxage=90, stale-while-revalidate=180');
    const out = await handlePostsPageAction(username, uid, cursor, offset);
    return res.status(out.statusCode).json(out.body);
  }

  if (action === 'likes') {
    const username = String(req.query.username || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '');
    const uid = String(req.query.uid || '').trim();
    const offset = Number(req.query.offset) || 0;
    if (!username) return res.status(400).json({ error: 'اسم المستخدم غير صالح' });
    res.setHeader('Cache-Control', 'public, s-maxage=90, stale-while-revalidate=180');
    const out = await handleLikesPageAction(username, uid, offset);
    return res.status(out.statusCode).json(out.body);
  }

  if (action === 'people') {
    const username = String(req.query.username || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '');
    const kind = req.query.kind === 'following' ? 'following' : 'followers';
    const uid = String(req.query.uid || '').trim();
    const offset = Number(req.query.offset) || 0;
    if (!username) return res.status(400).json({ error: 'اسم المستخدم غير صالح' });
    res.setHeader('Cache-Control', 'public, s-maxage=90, stale-while-revalidate=180');
    const out = await handlePeopleAction(username, kind, uid, offset);
    return res.status(out.statusCode).json(out.body);
  }

  if (action === 'people') {
    const username = String(req.query.username || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '');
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