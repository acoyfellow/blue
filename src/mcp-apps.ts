/**
 * Self-contained MCP App HTML resources (`ui://blue/*`, zero external CDNs).
 * Each view speaks standard MCP Apps JSON-RPC over `window.parent.postMessage`
 * (`tools/call`) so it works inside my-ax, Claude Desktop, or any MCP Apps host.
 */

export interface McpAppResource {
  readonly uri: string;
  readonly name: string;
  readonly description: string;
  readonly mimeType: 'text/html;profile=mcp-app';
  readonly html: string;
}

const SHARED_CSS = `
  :root { color-scheme: dark light; --bg: #0b0d12; --card: #141821; --line: #232938; --fg: #edf0f7; --mut: #8b95ab; --blue: #0a84ff; --green: #30d158; --red: #ff453a; --amber: #ff9f0a; }
  @media (prefers-color-scheme: light) { :root { --bg: #f6f7fa; --card: #ffffff; --line: #e2e6ef; --fg: #11141c; --mut: #5c667a; } }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 14px; font: 13px/1.45 -apple-system, BlinkMacSystemFont, ui-sans-serif, system-ui, sans-serif; background: var(--bg); color: var(--fg); }
  .bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
  h1 { font-size: 14px; margin: 0; font-weight: 600; display: flex; align-items: center; gap: 8px; }
  .pill { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: var(--card); border: 1px solid var(--line); color: var(--mut); }
  .pill.ok { color: var(--green); border-color: color-mix(in srgb, var(--green) 40%, var(--line)); }
  .pill.bad { color: var(--red); border-color: color-mix(in srgb, var(--red) 40%, var(--line)); }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 12px; margin-bottom: 10px; }
  input, button, select { font: inherit; color: var(--fg); background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 7px 10px; }
  button { cursor: pointer; font-weight: 500; }
  button.primary { background: var(--blue); border-color: var(--blue); color: #fff; }
  button:disabled { opacity: .5; cursor: default; }
  .row { display: flex; gap: 8px; align-items: center; }
  .grow { flex: 1; }
  .mut { color: var(--mut); font-size: 12px; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  .bubble { max-width: 82%; padding: 8px 12px; border-radius: 16px; margin: 4px 0; word-wrap: break-word; }
  .bubble.me { background: var(--blue); color: #fff; margin-left: auto; border-bottom-right-radius: 4px; }
  .bubble.them { background: var(--card); border: 1px solid var(--line); margin-right: auto; border-bottom-left-radius: 4px; }
  .list { display: flex; flex-direction: column; gap: 6px; }
  .item { padding: 8px 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--bg); }
`;

const MCP_BRIDGE_JS = `
  let _id = 1;
  const _pending = new Map();
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || m.jsonrpc !== '2.0') return;
    if (m.id && _pending.has(m.id)) {
      const { resolve, reject } = _pending.get(m.id);
      _pending.delete(m.id);
      if (m.error) reject(new Error(m.error.message || 'MCP error'));
      else resolve(m.result);
    }
  });
  function callTool(name, args = {}) {
    const id = _id++;
    return new Promise((resolve, reject) => {
      _pending.set(id, { resolve, reject });
      window.parent.postMessage({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }, '*');
      setTimeout(() => { if (_pending.has(id)) { _pending.delete(id); reject(new Error('timeout')); } }, 20000);
    }).then((res) => {
      const txt = res?.content?.[0]?.text ?? '{}';
      try { return JSON.parse(txt); } catch { return { raw: txt }; }
    });
  }
  function esc(s) { return String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
`;

function wrap(title: string, body: string, script: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${title}</title>
<style>${SHARED_CSS}</style>
</head>
<body>
${body}
<script>${MCP_BRIDGE_JS}\n${script}</script>
</body>
</html>`;
}

export const BLUE_MCP_APPS: readonly McpAppResource[] = [
  {
    uri: 'ui://blue/thread',
    name: 'Blue Bubble Thread',
    description: 'Live iMessage conversation viewer and fail-closed composer with dry-run preview.',
    mimeType: 'text/html;profile=mcp-app',
    html: wrap(
      'Blue Bubble Thread',
      `<div class="bar">
        <h1>Blue Bubble Thread <span id="status" class="pill">ready</span></h1>
        <button id="refresh">Refresh</button>
      </div>
      <div id="msgs" class="card list" style="min-height:140px"><div class="mut">Loading recent messages...</div></div>
      <div class="card">
        <div class="row" style="margin-bottom:8px">
          <input id="to" class="grow" placeholder="+12152601407 or chat handle" />
          <label class="mut row" style="gap:4px"><input id="dry" type="checkbox" checked /> dry-run</label>
        </div>
        <div class="row">
          <input id="text" class="grow" placeholder="Type a blue bubble..." />
          <button id="send" class="primary">Send</button>
        </div>
        <div id="out" class="mut mono" style="margin-top:8px"></div>
      </div>`,
      `async function load() {
        const st = document.getElementById('status');
        st.textContent = 'syncing...';
        try {
          const data = await callTool('blue_recent', { limit: 20 });
          const arr = Array.isArray(data) ? data.slice().reverse() : [];
          const el = document.getElementById('msgs');
          el.innerHTML = arr.length ? arr.map(m =>
            '<div class="bubble ' + (m.isFromMe ? 'me' : 'them') + '">' +
            '<div>' + esc(m.text) + '</div>' +
            '<div class="mut" style="font-size:10px;opacity:.75;margin-top:2px">' + esc(m.handle || m.chatIdentifier) + ' · ' + esc((m.timestamp || '').slice(11, 19)) + '</div>' +
            '</div>'
          ).join('') : '<div class="mut">No messages yet.</div>';
          if (arr.length && !document.getElementById('to').value) {
            document.getElementById('to').value = arr[arr.length - 1].handle || arr[arr.length - 1].chatIdentifier || '';
          }
          st.textContent = arr.length + ' msgs';
          st.className = 'pill ok';
        } catch (e) {
          st.textContent = 'error';
          st.className = 'pill bad';
          document.getElementById('msgs').innerHTML = '<div class="mut">' + esc(e.message) + '</div>';
        }
      }
      document.getElementById('refresh').onclick = load;
      document.getElementById('send').onclick = async () => {
        const to = document.getElementById('to').value.trim();
        const text = document.getElementById('text').value.trim();
        const dryRun = document.getElementById('dry').checked;
        if (!to || !text) return;
        const out = document.getElementById('out');
        out.textContent = 'sending...';
        try {
          const res = await callTool('blue_send', { to, text, dryRun });
          out.textContent = JSON.stringify(res);
          if (!dryRun) { document.getElementById('text').value = ''; load(); }
        } catch (e) { out.textContent = 'error: ' + e.message; }
      };
      load();`,
    ),
  },
  {
    uri: 'ui://blue/voice',
    name: 'Blue Voice Call Deck',
    description: 'FaceTime Audio call controls, loopback TTS pad, and live call audit log.',
    mimeType: 'text/html;profile=mcp-app',
    html: wrap(
      'Blue Voice Call Deck',
      `<div class="bar">
        <h1>Blue Voice Call Deck <span id="status" class="pill">FaceTime Audio</span></h1>
        <button id="refresh">Refresh</button>
      </div>
      <div class="card">
        <div class="row" style="margin-bottom:8px">
          <input id="target" class="grow" placeholder="+12152601407" />
          <button id="call" class="primary">Call Owner</button>
        </div>
        <div class="row">
          <input id="say" class="grow" placeholder="Speak into Blue Voice Loopback..." />
          <button id="speak">Speak</button>
        </div>
        <div id="out" class="mut mono" style="margin-top:8px"></div>
      </div>
      <div id="log" class="card list"><div class="mut">Loading voice audit log...</div></div>`,
      `async function load() {
        try {
          const data = await callTool('blue_voice_log', { limit: 15 });
          const events = Array.isArray(data?.events) ? data.events.slice().reverse() : [];
          document.getElementById('log').innerHTML = events.length ? events.map(ev =>
            '<div class="item mono"><b>' + esc(ev.event) + '</b> · ' + esc(ev.caller || ev.target || '') +
            ' <span class="mut">' + esc(ev.ts || '') + '</span></div>'
          ).join('') : '<div class="mut">No voice events recorded yet.</div>';
        } catch (e) {
          document.getElementById('log').innerHTML = '<div class="mut">' + esc(e.message) + '</div>';
        }
      }
      document.getElementById('refresh').onclick = load;
      document.getElementById('call').onclick = async () => {
        const to = document.getElementById('target').value.trim();
        if (!to) return;
        document.getElementById('out').textContent = JSON.stringify(await callTool('blue_voice_call', { to }));
        load();
      };
      document.getElementById('speak').onclick = async () => {
        const text = document.getElementById('say').value.trim();
        if (!text) return;
        document.getElementById('out').textContent = JSON.stringify(await callTool('blue_voice_speak', { text }));
      };
      load();`,
    ),
  },
  {
    uri: 'ui://blue/iphone',
    name: 'Live iPhone Inspector',
    description: 'USB iPhone doctor, live axAuditDaemon Accessibility tree, and app launcher.',
    mimeType: 'text/html;profile=mcp-app',
    html: wrap(
      'Live iPhone Inspector',
      `<div class="bar">
        <h1>Live iPhone Inspector <span id="status" class="pill">USB</span></h1>
        <button id="refresh">Refresh</button>
      </div>
      <div id="doc" class="card mono mut">Checking USB device...</div>
      <div class="card">
        <div class="row">
          <input id="bundle" class="grow" placeholder="com.apple.weather" />
          <button id="launch" class="primary">Launch App</button>
        </div>
        <div id="out" class="mut mono" style="margin-top:8px"></div>
      </div>
      <div class="card">
        <input id="filter" class="grow" style="width:100%;margin-bottom:8px" placeholder="Filter live Accessibility tree..." />
        <div id="tree" class="list"><div class="mut">No snapshot yet.</div></div>
      </div>`,
      `let _els = [];
      function renderTree() {
        const q = document.getElementById('filter').value.trim().toLowerCase();
        const shown = q ? _els.filter(e => (e.caption || '').toLowerCase().includes(q)) : _els;
        document.getElementById('tree').innerHTML = shown.length ? shown.map(e =>
          '<div class="item"><b>[' + e.index + ']</b> ' + esc(e.caption || e.spoken) + '</div>'
        ).join('') : '<div class="mut">No matching UI elements.</div>';
      }
      async function load() {
        const st = document.getElementById('status');
        try {
          const doc = await callTool('blue_iphone_doctor', {});
          st.textContent = doc.online ? 'online' : 'offline';
          st.className = 'pill ' + (doc.online ? 'ok' : 'bad');
          document.getElementById('doc').textContent = JSON.stringify(doc.detail || doc);
          if (doc.online) {
            const snap = await callTool('blue_iphone_snapshot', { limit: 25 });
            _els = Array.isArray(snap.elements) ? snap.elements : [];
            renderTree();
          }
        } catch (e) {
          st.textContent = 'error'; st.className = 'pill bad';
          document.getElementById('doc').textContent = e.message;
        }
      }
      document.getElementById('filter').oninput = renderTree;
      document.getElementById('refresh').onclick = load;
      document.getElementById('launch').onclick = async () => {
        const bundle = document.getElementById('bundle').value.trim();
        if (!bundle) return;
        document.getElementById('out').textContent = JSON.stringify(await callTool('blue_iphone_launch', { bundle }));
        setTimeout(load, 1200);
      };
      load();`,
    ),
  },
  {
    uri: 'ui://blue/audit',
    name: 'Blue Security & Audit Feed',
    description: 'Live audit trail of all iMessage sends, FaceTime calls, and blocked attempts.',
    mimeType: 'text/html;profile=mcp-app',
    html: wrap(
      'Blue Security & Audit Feed',
      `<div class="bar">
        <h1>Blue Security & Audit Feed <span id="count" class="pill">0 events</span></h1>
        <button id="refresh">Refresh</button>
      </div>
      <div id="feed" class="card list"><div class="mut">Loading audit logs...</div></div>`,
      `async function load() {
        try {
          const data = await callTool('blue_audit_log', { limit: 40 });
          const evs = Array.isArray(data?.events) ? data.events.slice().reverse() : [];
          document.getElementById('count').textContent = evs.length + ' events';
          document.getElementById('feed').innerHTML = evs.length ? evs.map(ev =>
            '<div class="item mono">' + esc(JSON.stringify(ev)) + '</div>'
          ).join('') : '<div class="mut">No audit entries yet.</div>';
        } catch (e) {
          document.getElementById('feed').innerHTML = '<div class="mut">' + esc(e.message) + '</div>';
        }
      }
      document.getElementById('refresh').onclick = load;
      load();`,
    ),
  },
];

export function getMcpApp(uri: string): McpAppResource | undefined {
  return BLUE_MCP_APPS.find((a) => a.uri === uri);
}
