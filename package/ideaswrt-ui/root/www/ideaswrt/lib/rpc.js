const NULL_SID = '00000000000000000000000000000000';
const KEY = 'ideas-public-sid';
export const DEFAULT_LAN_IP = '192.168.50.1';
export const AP_FALLBACK_IP = '192.168.50.254';
let sid = null, seq = 0;

try { sid = localStorage.getItem(KEY); } catch (e) {}

export class AuthError extends Error {}

const UBUS = [ 'OK', 'Invalid command', 'Invalid argument', 'Method not found', 'Not found',
	'No data', 'Permission denied', 'Timeout', 'Not supported', 'Unknown error', 'Connection failed' ];

export async function call(object, method, args = {}, session = sid, { timeout = 15000 } = {}) {
	const ac = new AbortController(), t = setTimeout(() => ac.abort(), timeout);
	try {
		const res = await fetch('/ubus', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method: 'call', params: [ session || NULL_SID, object, method, args ] }),
			signal: ac.signal
		});
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const j = await res.json();
		/* -32002 "Access denied": no session, or it expired */
		if (j.error)
			throw j.error.code == -32002 ? new AuthError(j.error.message) : new Error(`${object}.${method}: ${j.error.message}`);
		const [ code, data ] = j.result;
		if (code == 6 && session == sid)
			throw new AuthError(`${object}.${method}: permission denied`);
		if (code != 0)
			throw new Error(`${object}.${method}: ${UBUS[code] || code}`);
		return data ?? {};
	} finally { clearTimeout(t); }
}

export const maybe = (object, method, args, fallback = {}) =>
	call(object, method, args).catch(e => { if (e instanceof AuthError) throw e; return fallback; });

export const loggedIn = () => !!sid;

function setCookie(value, maxAge) {
	const name = location.protocol == 'https:' ? 'sysauth_https' : 'sysauth_http';
	document.cookie = `${name}=${value}; path=/cgi-bin/luci/; SameSite=Strict${maxAge != null ? `; Max-Age=${maxAge}` : ''}${location.protocol == 'https:' ? '; Secure' : ''}`;
}

export async function factorySession(action) {
	const r = await call('session', 'login', { username: 'root', password: '' }, NULL_SID).catch(() => null);
	const id = r?.ubus_rpc_session;
	if (!id) return false;
	try { return action ? await action(id) : true; }
	finally { await call('session', 'destroy', {}, id).catch(() => {}); }
}

export async function login(password) {
	if (!password) return false;
	const r = await call('session', 'login', { username: 'root', password }, NULL_SID).catch(() => null);
	if (!r?.ubus_rpc_session)
		return false;
	sid = r.ubus_rpc_session;
	const token = [ ...crypto.getRandomValues(new Uint8Array(16)) ].map(b => b.toString(16).padStart(2, '0')).join('');
	await call('session', 'set', { values: { token } }).catch(() => {});
	try { if (password) localStorage.setItem(KEY, sid); else localStorage.removeItem(KEY); } catch (e) {}
	setCookie(sid);
	return true;
}

export async function logout() {
	await call('session', 'destroy', {}).catch(() => {});
	forget();
}

export function forget() {
	sid = null;
	try { localStorage.removeItem(KEY); } catch (e) {}
	setCookie('', 0);
}

const store = {};

export const uci = {
	async load(...configs) {
		await Promise.all(configs.map(c => maybe('uci', 'get', { config: c }, { values: {} })
			.then(r => { store[c] = r.values || {}; })));
	},
	sections(config, type) {
		return Object.values(store[config] || {})
			.filter(s => !type || s['.type'] == type)
			.sort((a, b) => a['.index'] - b['.index']);
	},
	get(config, section, option) {
		const m = /^@(.+)\[(-?\d+)\]$/.exec(section);
		const s = m ? this.sections(config, m[1]).at(+m[2]) : store[config]?.[section];
		return option ? s?.[option] : s;
	}
};

export const list = v => v == null ? [] : Array.isArray(v) ? v : String(v).split(/\s+/).filter(Boolean);

export const sessionId = () => sid;

export async function upload(path, file) {
	const body = new FormData();
	body.append('sessionid', sid);
	body.append('filename', path);
	body.append('filemode', '0600');
	body.append('filedata', file);
	const ac = new AbortController(), t = setTimeout(() => ac.abort(), 120000);
	try {
		const r = await fetch('/cgi-bin/cgi-upload', { method: 'POST', body, signal: ac.signal });
		if (r.status == 403) throw new AuthError('upload: access denied');
		if (!r.ok) throw new Error(`Upload failed (${r.status})`);
		return await r.json();
	} finally { clearTimeout(t); }
}

export function routerMode() {
	const mode = uci.get('ideaswrt', 'setup', 'mode');
	if (mode == 'ap') return 'ap';
	if (mode == 'bridge' && uci.get('network', 'wan', 'disabled') == '1') return 'bridge';
	if (uci.get('network', 'lan', 'proto') == 'dhcp' && uci.get('dhcp', 'lan', 'ignore') == '1') return 'ap';
	return mode == 'halfbridge' ? mode : /^pon/.test(uci.get('network', 'wan', 'device') || '') ? 'combo' : 'router';
}
