const http = require('http');
const { URL } = require('url');
const WebSocket = require('ws');
const { createClient } = require('@supabase/supabase-js');

const KICK_CHANNEL = process.env.KICK_CHANNEL || 'mohamodali-tm';
const KICK_CHATROOM_ID = Number(process.env.KICK_CHATROOM_ID || 126525258);
const PUSHER_APP_KEY = process.env.PUSHER_APP_KEY || '34bf7a0ff419a2a775b9';
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://omciwbdgcmhkdqguycrf.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_KEY;
if (!SUPABASE_KEY || SUPABASE_KEY.startsWith('sb_publishable_')) {
  console.error('FATAL: SUPABASE_KEY must be a secret/service_role key');
  process.exit(1);
}
const KING_EMAIL = (process.env.KING_EMAIL || 'aliadamfff94@gmail.com').toLowerCase();
const POINTS_PER_CYCLE = Number(process.env.POINTS_PER_CYCLE || 2);
const DOUBLE_POINTS = process.env.DOUBLE_POINTS === 'true';
const COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
const ACTIVE_WINDOW_MS = 30 * 60 * 1000; // Stay active 30 min after last message (only while LIVE)
const IGNORED_BOTS = new Set(['botrix', 'kicklet', 'kickbot', 'nightbot', 'streamelements']);

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
const lastRewarded = new Map();
const activeChatters = new Map();

let wsStatus = 'Connecting...';
let lastErrorMsg = '';
let messagesSeen = 0;
let isStreamLive = false;
let liveCheckInfo = 'Checking...';
let kickChannelId = null;

const PORT = process.env.PORT || 3000;
http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  try {
    const parsed = new URL(req.url, `http://localhost:${PORT}`);
    if (parsed.pathname === '/set-live') {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      let isAuthorizedKing = false;
      if (token) {
        try {
          const { data: uData } = await supabase.auth.getUser(token);
          if (uData && uData.user && uData.user.email_confirmed_at && (uData.user.email || '').toLowerCase() === KING_EMAIL) {
            isAuthorizedKing = true;
          }
        } catch (e) {}
      }
      if (!isAuthorizedKing) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: false, error: 'Forbidden' }));
      }
      const liveParam = parsed.searchParams.get('live');
      isStreamLive = liveParam === '1' || liveParam === 'true';
      liveCheckInfo = isStreamLive ? 'Owner: LIVE' : 'Owner: OFFLINE';
      if (!isStreamLive) activeChatters.clear();
      console.log(`[OWNER] Stream set to ${isStreamLive ? 'LIVE' : 'OFFLINE'}`);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, isStreamLive, liveCheckInfo }));
    }

    if (parsed.pathname === '/points') {
      const rawUser = (parsed.searchParams.get('user') || '').trim().replace(/^@/, '');
      if (!rawUser) {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('اكتب اسمك بعد الأمر');
      }
      const key = rawUser.toLowerCase();
      const { data, error } = await supabase
        .from('store_users')
        .select('points')
        .eq('username', key)
        .maybeSingle();

      if (error) {
        console.error('Points lookup error:', error.message);
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end(`@${rawUser} لديك 0 نقطة K في متجر MohammedAli_tm`);
      }

      const pts = data ? Number(data.points || 0) : 0;
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(`@${rawUser} لديك ${pts} نقطة K في متجر MohammedAli_tm`);
    }

    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(
      `MohammedAli_tm Kick Points Bot is running.\n` +
      `Chatroom: ${KICK_CHATROOM_ID}\n` +
      `Stream Live: ${isStreamLive ? 'YES (LIVE)' : 'NO (OFFLINE)'} (${liveCheckInfo})\n` +
      `WebSocket: ${wsStatus}\n` +
      `Messages seen: ${messagesSeen}\n` +
      (lastErrorMsg ? `Last error: ${lastErrorMsg}\n` : '')
    );
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Server error');
  }
}).listen(PORT, () => {
  console.log(`HTTP server listening on port ${PORT}`);
});

async function checkStreamLive() {
  try {
    const res = await fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(KICK_CHANNEL)}`, {
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
        'Referer': 'https://kick.com/'
      }
    });
    if (!res.ok) {
      if (!liveCheckInfo.startsWith('Owner:') && !liveCheckInfo.startsWith('Chat:')) {
        liveCheckInfo = `HTTP ${res.status} - Use !لايف in chat or Store LIVE button`;
      }
      return isStreamLive;
    }
    const data = await res.json();
    if (data && data.id) kickChannelId = data.id;
    isStreamLive = Boolean(data && data.livestream);
    liveCheckInfo = isStreamLive ? 'API: LIVE' : 'API: OFFLINE';
    if (!isStreamLive) {
      activeChatters.clear();
    }
    return isStreamLive;
  } catch (err) {
    if (!liveCheckInfo.startsWith('Owner:') && !liveCheckInfo.startsWith('Chat:')) {
      liveCheckInfo = `Err: ${err.message}`;
    }
    return isStreamLive;
  }
}

async function awardPoints(kickUsername, amount) {
  if (!isStreamLive) return;
  const clean = String(kickUsername || '').trim();
  if (!clean) return;
  const key = clean.toLowerCase();
  if (IGNORED_BOTS.has(key)) return;

  try {
    const { data, error } = await supabase.rpc('bot_award_points', {
      p_kick_username: clean,
      p_amount: amount
    });

    if (error) {
      lastErrorMsg = error.message;
      console.error('Supabase bot_award_points error:', error.message);
      return;
    }

    const total = data && data.points !== undefined ? data.points : '?';
    console.log(`[+] Awarded +${amount} K to ${clean} (Total: ${total})`);
  } catch (err) {
    lastErrorMsg = err.message;
    console.error('Supabase error:', err.message);
  }
}

async function getChatroomId() {
  if (KICK_CHATROOM_ID) return KICK_CHATROOM_ID;
  try {
    const res = await fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(KICK_CHANNEL)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data && data.chatroom && data.chatroom.id) {
      return data.chatroom.id;
    }
  } catch (err) {
    console.error('Could not fetch chatroom ID automatically:', err.message);
  }
  return 126525258;
}

function isBroadcasterOrMod(payload) {
  const sender = payload && payload.sender;
  if (!sender) return false;
  const uname = (sender.username || '').toLowerCase();
  if (uname === KICK_CHANNEL.toLowerCase() || uname === 'mohamedali_tm' || uname === 'mohammedali_tm') return true;
  const badges = (sender.identity && Array.isArray(sender.identity.badges)) ? sender.identity.badges : [];
  return badges.some(b => b && (b.type === 'broadcaster' || b.type === 'moderator'));
}

function connectChatWebSocket(chatroomId) {
  const wsUrl = `wss://ws-us2.pusher.com/app/${PUSHER_APP_KEY}?protocol=7&client=js&version=8.4.0&flash=false`;
  const ws = new WebSocket(wsUrl, {
    headers: {
      Origin: 'https://kick.com',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
    }
  });

  let pingTimer = null;

  ws.on('open', () => {
    wsStatus = 'Connected (waiting subscription)';
    console.log(`Connected to Kick Pusher for chatroom ${chatroomId}`);
    pingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ event: 'pusher:ping', data: {} }));
      }
    }, 30000);
  });

  ws.on('message', async (raw) => {
    try {
      const msg = JSON.parse(raw.toString());

      if (msg.event === 'pusher:connection_established') {
        ws.send(JSON.stringify({
          event: 'pusher:subscribe',
          data: { auth: '', channel: `chatrooms.${chatroomId}.v2` }
        }));
        if (kickChannelId) {
          ws.send(JSON.stringify({
            event: 'pusher:subscribe',
            data: { auth: '', channel: `channel.${kickChannelId}` }
          }));
        }
      } else if (msg.event === 'pusher_internal:subscription_succeeded') {
        wsStatus = 'Subscribed & Listening';
        lastErrorMsg = '';
        console.log(`Subscribed to ${msg.channel || 'chatroom'}`);
      } else if (msg.event === 'pusher:ping') {
        ws.send(JSON.stringify({ event: 'pusher:pong', data: {} }));
      } else if (msg.event === 'App\\Events\\StreamerIsLive') {
        isStreamLive = true;
        liveCheckInfo = 'Pusher: LIVE';
        console.log('[LIVE] Stream started!');
      } else if (msg.event === 'App\\Events\\StopStreamBroadcast') {
        isStreamLive = false;
        liveCheckInfo = 'Pusher: OFFLINE';
        activeChatters.clear();
        console.log('[OFFLINE] Stream ended!');
      } else if (msg.event === 'pusher:error') {
        lastErrorMsg = typeof msg.data === 'string' ? msg.data : JSON.stringify(msg.data);
        wsStatus = `Pusher Error: ${lastErrorMsg}`;
        console.error('Pusher error:', lastErrorMsg);
      } else if (msg.event === 'App\\Events\\ChatMessageEvent' || msg.event === 'App\\Events\\ChatMessageSentEvent') {
        messagesSeen++;
        const payload = typeof msg.data === 'string' ? JSON.parse(msg.data) : msg.data;
        const sender = payload && payload.sender && payload.sender.username;
        const content = ((payload && payload.content) || '').trim().toLowerCase();
        if (!sender) return;

        // Broadcaster or Mod can toggle LIVE/OFFLINE from Kick chat
        if ((content === '!لايف' || content === '!live') && isBroadcasterOrMod(payload)) {
          isStreamLive = true;
          liveCheckInfo = `Chat: LIVE (by ${sender})`;
          console.log(`[CHAT] Stream set to LIVE by ${sender}`);
          return;
        }
        if ((content === '!ايقاف' || content === '!إيقاف' || content === '!offline') && isBroadcasterOrMod(payload)) {
          isStreamLive = false;
          liveCheckInfo = `Chat: OFFLINE (by ${sender})`;
          activeChatters.clear();
          console.log(`[CHAT] Stream set to OFFLINE by ${sender}`);
          return;
        }

        // Handle !link CODE / !ربط CODE anytime (even offline) to verify Kick account ownership
        if (content.startsWith('!link ') || content.startsWith('!ربط ')) {
          const linkCode = content.split(/\s+/)[1] ? content.split(/\s+/)[1].trim().toUpperCase() : '';
          if (linkCode) {
            try {
              const { error: linkErr } = await supabase.rpc('bot_verify_kick_link', {
                p_code: linkCode,
                p_kick_username: sender
              });
              if (linkErr) {
                console.error('[LINK] Failed:', linkErr.message);
              } else {
                console.log(`[LINK] Linked Kick user ${sender} with code ${linkCode}`);
              }
            } catch (e) {
              console.error('[LINK] Error:', e.message);
            }
          }
          return;
        }

        // Only award points when stream is LIVE, and ignore bot commands (like !نقاطي)
        if (!isStreamLive) return;
        if (content.startsWith('!')) return;

        const key = sender.toLowerCase();
        if (IGNORED_BOTS.has(key)) return;

        const now = Date.now();
        activeChatters.set(key, { display: sender, lastSeen: now });

        const prev = lastRewarded.get(key) || 0;
        if (now - prev >= COOLDOWN_MS) {
          lastRewarded.set(key, now);
          const amt = DOUBLE_POINTS ? POINTS_PER_CYCLE * 2 : POINTS_PER_CYCLE;
          await awardPoints(sender, amt);
        }
      }
    } catch (e) {
      console.error('Message parse error:', e.message);
    }
  });

  ws.on('close', (code, reason) => {
    if (pingTimer) clearInterval(pingTimer);
    wsStatus = `Closed (${code})`;
    console.log(`WebSocket closed (${code} ${reason || ''}), reconnecting in 5s...`);
    setTimeout(() => connectChatWebSocket(chatroomId), 5000);
  });

  ws.on('error', (err) => {
    lastErrorMsg = err.message;
    wsStatus = `Error: ${err.message}`;
    console.error('WebSocket error:', err.message);
  });
}

// Check stream status & award passive points every 60s ONLY while LIVE
setInterval(async () => {
  await checkStreamLive();
  if (!isStreamLive) return;
  const now = Date.now();
  const amt = DOUBLE_POINTS ? POINTS_PER_CYCLE * 2 : POINTS_PER_CYCLE;
  for (const [key, info] of activeChatters.entries()) {
    if (now - info.lastSeen > ACTIVE_WINDOW_MS) {
      activeChatters.delete(key);
      continue;
    }
    const prev = lastRewarded.get(key) || 0;
    if (now - prev >= COOLDOWN_MS) {
      lastRewarded.set(key, now);
      await awardPoints(info.display, amt);
    }
  }
}, 60 * 1000);

(async () => {
  await checkStreamLive();
  const chatroomId = await getChatroomId();
  connectChatWebSocket(chatroomId);
})();
