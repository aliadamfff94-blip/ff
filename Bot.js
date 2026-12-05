const http = require('http');
const WebSocket = require('ws');
const { createClient } = require('@supabase/supabase-js');

const KICK_CHANNEL = process.env.KICK_CHANNEL || 'mohamodali-tm';
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://omciwbdgcmhkdqguycrf.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_KEY || 'sb_publishable_6HGYSLWnSRdb3gqoYkX3ug_c1hy0q0r';
const POINTS_PER_CYCLE = Number(process.env.POINTS_PER_CYCLE || 2);
const DOUBLE_POINTS = process.env.DOUBLE_POINTS === 'true';
const COOLDOWN_MS = 5 * 60 * 1000;

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
const lastRewarded = new Map();

const PORT = process.env.PORT || 3000;
http.createServer(async (req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  try {
    const urlObj = new URL(req.url, `http://${req.headers.host}`);
    if (urlObj.pathname === '/points') {
      const u = (urlObj.searchParams.get('user') || '').replace(/^@/, '').trim().toLowerCase();
      if (!u) return res.end('اكتب الأمر هكذا: !points');
      const { data } = await supabase.from('store_users').select('points').eq('username', u).maybeSingle();
      const pts = data ? (data.points || 0) : 0;
      return res.end(`@${u} لديك ${pts} نقطة K في متجر MohamodAli_tm`);
    }
  } catch (e) {}
  res.end('MohamodAli_tm Kick Points Bot is running.');
}).listen(PORT, () => {
  console.log(`HTTP server listening on port ${PORT}`);
});

async function awardPoints(kickUsername, amount) {
  const clean = String(kickUsername || '').trim();
  if (!clean) return;
  const key = clean.toLowerCase();

  try {
    const { data: existing } = await supabase
      .from('store_users')
      .select('username, display_name, points')
      .eq('username', key)
      .maybeSingle();

    const currentPts = existing ? (existing.points || 0) : 0;
    const newPts = currentPts + amount;

    await supabase.from('store_users').upsert({
      username: key,
      display_name: existing && existing.display_name ? existing.display_name : clean,
      provider: 'Kick',
      points: newPts
    }, { onConflict: 'username' });

    console.log(`[+] Awarded +${amount} K to ${clean} (Total: ${newPts})`);
  } catch (err) {
    console.error('Supabase error:', err.message);
  }
}

async function getChatroomId() {
  if (process.env.KICK_CHATROOM_ID) {
    return Number(process.env.KICK_CHATROOM_ID);
  }
  return 126525258;
}

function connectChatWebSocket(chatroomId) {
  const wsUrl = 'wss://ws-us2.pusher.com/app/32cbd69e4b950bf97679?protocol=7&client=js&version=8.4.0-rc2&flash=false';
  const ws = new WebSocket(wsUrl);

  ws.on('open', () => {
    console.log(`Connected to Kick Pusher for chatroom ${chatroomId}`);
    ws.send(JSON.stringify({
      event: 'pusher:subscribe',
      data: { auth: '', channel: `chatrooms.${chatroomId}.v2` }
    }));
  });

  ws.on('message', async (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.event === 'App\\Events\\ChatMessageEvent') {
        const payload = JSON.parse(msg.data);
        const sender = payload.sender && payload.sender.username;
        const content = (payload.content || '').trim().toLowerCase();
        if (!sender) return;

        const now = Date.now();
        const prev = lastRewarded.get(sender.toLowerCase()) || 0;
        const isClaim = content.startsWith('!claim');

        if (now - prev >= COOLDOWN_MS || (isClaim && now - prev >= 60 * 1000)) {
          lastRewarded.set(sender.toLowerCase(), now);
          const amt = DOUBLE_POINTS ? POINTS_PER_CYCLE * 2 : POINTS_PER_CYCLE;
          await awardPoints(sender, amt);
        }
      }
    } catch (e) {}
  });

  ws.on('close', () => {
    console.log('WebSocket closed, reconnecting in 5s...');
    setTimeout(() => connectChatWebSocket(chatroomId), 5000);
  });

  ws.on('error', (err) => {
    console.error('WebSocket error:', err.message);
  });
}

(async () => {
  const chatroomId = await getChatroomId();
  connectChatWebSocket(chatroomId);
})();
