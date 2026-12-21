/*
 * App shell: login, the hash router (#/home, #/wifi …), the sidebar (laptop)
 * and dock (phone), and the page lifecycle. Each page is an ES module in
 * pages/ exporting { title, render(main, ctx) }; render may return a function
 * that runs every 5 s while the page is open and the tab is visible.
 */
import { h, field, icon, logo, passwordButton } from './lib/ui.js';
import { t, tr, getLang, toggleLang } from './lib/i18n.js';
import { routerMode, call, factorySession, login, logout, forget, loggedIn, uci, AuthError } from './lib/rpc.js';
import { networkArt } from './lib/art.js';
import { loadOtaStatus, otaLink } from './lib/ota.js';

const LUCI = '/cgi-bin/luci/';
const navGeneral = () => [
	[ 'home', t('nav_home'), 'home' ],
	[ 'setup', t('nav_setup'), 'wand' ],
	[ 'wan', 'Internet (WAN)', 'globe' ],
	[ 'lan', tr('Local network (LAN)', 'Rangkaian (LAN)'), 'cable' ],
	[ 'wifi', t('nav_wifi'), 'wifi' ],
	[ 'devices', t('nav_devices'), 'devices' ],
	[ 'system', advanced ? t('nav_system') : 'Router', advanced ? 'system' : 'box' ]
];
const navAdvanced = () => [
	[ 'tools', t('nav_tools'), 'activity' ],
	[ 'dns', t('nav_dns'), 'shield' ],
	[ 'fibre', t('nav_fibre'), 'fibre' ],
	[ 'vpn', t('nav_vpn'), 'vpn' ]
];
const allNav = () => [ ...navGeneral(), ...(advanced ? navAdvanced() : []) ];
let advanced = sessionStorage.getItem('ideas-advanced') == '1';
const PAGES = [ 'lan', 'wan', 'home', 'fibre', 'wifi', 'devices', 'network', 'system', 'vpn', 'setup', 'tools', 'dns' ];

document.documentElement.lang = getLang();
const app = document.getElementById('app');
let timer = null;

const nav = () => allNav().filter(n => n[0] != 'wifi' || hasWifi());
const hasWifi = () => uci.sections('wireless', 'wifi-device').length > 0;
const dock = () => [ 'home', hasWifi() ? 'wifi' : 'setup', 'devices', 'more' ];

function discardEdits() {
	return !document.querySelector('#main')?.dataset.edited ||
		confirm(tr('Discard unsaved changes?', 'Abaikan perubahan yang belum disimpan?'));
}

function switchMode(next, page = route()) {
	if (!discardEdits()) return;
	advanced = next;
	sessionStorage.setItem('ideas-advanced', next ? '1' : '0');
	if (next && page == 'setup') page = 'manual';
	if (!next && page == 'manual') page = 'setup';
	if (!next && navAdvanced().some(([ id ]) => id == page)) page = 'home';
	if (page == route()) show();
	else location.hash = '#/' + page;
}

function modeSwitch() {
	return h('div', { class: 'mode-switch', role: 'group', 'aria-label': tr('Settings view', 'Paparan tetapan') },
		[ tr('Basic', 'Asas'), tr('Advanced', 'Lanjutan') ].map((label, i) =>
			h('button', { type: 'button', 'aria-pressed': String(advanced == Boolean(i)),
				onclick: () => { if (advanced != Boolean(i)) switchMode(Boolean(i)); } }, label)));
}

const THEMES = () => ({ '': [ t('theme_auto'), 'auto' ], light: [ t('theme_light'), 'sun' ], dark: [ t('theme_dark'), 'moon' ] });
const NEXT = { '': 'light', light: 'dark', dark: '' };
const getTheme = () => { try { return localStorage.getItem('alphawrt-theme') || ''; } catch (e) { return ''; } };
function themeButton(cls) {
	const draw = b => {
		const tm = THEMES()[getTheme()];
		b.replaceChildren(icon(tm[1], 'size-4'), h('span', { class: cls ? 'hidden xl:inline' : 'sr-only' }, `${t('theme_prefix')}: ${tm[0]}`));
	};
	const b = h('button', { type: 'button', 'data-theme-button': '', class: cls || 'btn btn-ghost btn-sm btn-square', title: 'Light / Dark', onclick: () => {
		const tm = NEXT[getTheme()];
		try { tm ? localStorage.setItem('alphawrt-theme', tm) : localStorage.removeItem('alphawrt-theme'); } catch (e) {}
		if (tm) document.documentElement.dataset.theme = tm == 'dark' ? 'alphawrt-dark' : 'alphawrt';
		else delete document.documentElement.dataset.theme;
		document.querySelectorAll('[data-theme-button]').forEach(x => x.dispatchEvent(new Event('redraw')));
	} });
	b.addEventListener('redraw', () => draw(b));
	draw(b);
	return b;
}

function langButton(cls, redraw) {
	return h('button', {
		type: 'button',
		class: cls || 'btn btn-ghost btn-xs sm:btn-sm font-bold',
		title: 'Switch language (EN / BM)',
		onclick: () => {
			if (!discardEdits()) return;
			document.documentElement.lang = toggleLang();
			if (redraw) redraw();
			else if (loggedIn()) show();
			else app.replaceChildren(loginView());
		}
	}, icon('globe', 'size-4'), getLang() == 'en' ? 'EN' : 'BM');
}

function route() { return (location.hash.match(/^#\/([\w-]+)/) || [])[1] || 'home'; }

function shell(page, main) {
	const link = ([ id, label, ic ], cls) => h('a', { href: `#/${id}`, class: cls, 'aria-current': id == page ? 'page' : null }, icon(ic), label);
	const filterNav = items => items.filter(n => n[0] != 'wifi' || hasWifi());
	const mode = routerMode();
	const modeLabel = mode == 'ap' ? t('mode_ap_short') : mode == 'bridge' ? 'Bridge' : mode == 'halfbridge' ? 'Half-bridge' : t('mode_router_short');

	return h('div', { class: 'min-h-dvh flex flex-col' },
		h('header', { class: 'console-bar sticky top-0 z-20' },
			h('a', { href: '#/home', class: 'brand' }, logo('h-9 w-auto')),
			modeSwitch(),
			h('div', { class: 'hardware hidden lg:flex' }, 'GN630V', h('span', {}, modeLabel)),
			h('div', { class: 'tools flex items-center gap-1' },
				otaLink(),
				langButton(),
				themeButton('btn btn-ghost btn-sm'),
				advanced && h('a', { href: LUCI, class: 'hidden lg:inline-flex btn btn-ghost btn-sm' }, 'LuCI', icon('external', 'size-4')),
				h('a', { href: '#/logout', class: 'hidden lg:inline-flex btn btn-ghost btn-sm', title: t('logout'), 'aria-label': t('logout') }, icon('logout', 'size-4'), t('logout')))),
		h('div', { class: 'flex-1 flex min-w-0' },
			h('aside', { class: 'rail hidden lg:flex flex-col shrink-0 sticky overflow-y-auto' },
				h('div', { class: 'space-y-1' },
					h('div', { class: 'px-3 text-xs font-bold uppercase tracking-wider rail-label' }, t('sec_general')),
					h('ul', { class: 'menu w-full gap-0.5 p-0 text-sm' }, filterNav(navGeneral()).map(n => h('li', {}, link(n, n[0] == page ? 'menu-active font-semibold' : null))))),
				advanced && h('div', { class: 'space-y-1' },
					h('div', { class: 'px-3 text-xs font-bold uppercase tracking-wider rail-label' }, t('sec_advanced')),
					h('ul', { class: 'menu w-full gap-0.5 p-0 text-sm' }, filterNav(navAdvanced()).map(n => h('li', {}, link(n, n[0] == page ? 'menu-active font-semibold' : null))))),
				h('div', { class: 'rail-footer mt-auto text-xs' },
					h('div', { class: 'font-semibold' }, 'IDEAS Kuching'),
					h('div', {}, 'Public Edition'))),
			h('div', { class: 'flex-1 min-w-0' }, main)),
		/* Mobile bottom dock */
		h('nav', { class: 'dock lg:hidden bg-base-100 border-t border-base-300', 'aria-label': 'Main' }, dock().map(id => {
			const [ , label, ic ] = allNav().find(n => n[0] == id) || [ 'more', t('nav_more'), 'more' ];
			const on = id == page || (id == 'more' && !dock().includes(page));
			return h('a', { href: `#/${id}`, class: on ? 'dock-active text-primary' : null, 'aria-current': on ? 'page' : null },
				icon(ic), h('span', { class: 'dock-label' }, id == 'setup' ? t('quick_setup') : label));
		})));
}

function projectLink() {
	return h('a', { href: 'https://ideaskuching.org/ideasWRT', target: '_blank', rel: 'noopener noreferrer',
		class: 'inline-flex items-center gap-1 link link-hover font-medium text-primary' },
		'ideaskuching.org/ideasWRT', icon('external', 'size-3.5'));
}

let onboarding = false;

function setupCard(content, redraw) {
	document.title = t('nav_setup') + ' · IDEAS WRT';
	app.replaceChildren(h('main', { class: 'login-screen min-h-dvh grid place-items-center p-4' },
		h('section', { class: 'sign-in card bg-base-100 border border-base-300 w-full max-w-sm' },
			h('div', { class: 'card-body gap-4' },
				h('div', { class: 'flex items-center justify-between' }, logo('h-10 w-auto'), langButton('btn btn-ghost btn-sm', redraw)),
				content, h('div', { class: 'text-center text-sm' }, projectLink())))));
}

function welcome() {
	const router = networkArt('box');
	router.setAttribute('width', '120');
	router.setAttribute('height', '90');
	setupCard([
		h('div', { class: 'grid place-items-center' }, router),
		h('h1', { class: 'text-xl font-semibold text-center' }, tr('Welcome to IDEAS WRT', 'Selamat datang ke IDEAS WRT')),
		h('p', { class: 'text-center text-sm' }, tr('Set an admin password, connect to the internet and set up Wi-Fi.', 'Cipta kata laluan pentadbir, sambungkan internet dan tetapkan Wi-Fi.')),
		h('button', { class: 'btn btn-primary w-full', onclick: () => createPassword(false) }, t('nav_setup'), icon('chevron', 'size-4')),
		h('button', { class: 'btn btn-ghost w-full', onclick: () => createPassword(true) }, tr('Advanced / Manual', 'Lanjutan / Manual'))
	], welcome);
}

function createPassword(manual, password = '', confirmation = '') {
	const pw = field(tr('New password', 'Kata laluan baharu'), { password: true, autocomplete: 'new-password' });
	const confirm = field(tr('Confirm password', 'Sahkan kata laluan'), { password: true, autocomplete: 'new-password' });
	const error = h('p', { role: 'alert', class: 'text-error text-sm empty:hidden' });
	const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, tr('Save and continue', 'Simpan dan teruskan'));
	const back = h('button', { type: 'button', class: 'btn btn-ghost', onclick: welcome }, tr('Back', 'Kembali'));
	const form = h('form', { class: 'flex flex-col gap-4' },
		h('p', { class: 'text-sm font-semibold text-primary' }, manual ? tr('Manual setup', 'Persediaan manual') : t('nav_setup')),
		h('h1', { class: 'text-xl font-semibold' }, tr('Create an admin password', 'Cipta kata laluan pentadbir')),
		h('p', {}, tr('Use at least 8 characters to protect your router settings. You’ll set up Wi-Fi separately.', 'Gunakan sekurang-kurangnya 8 aksara untuk melindungi tetapan router. Wi-Fi ditetapkan secara berasingan.')),
		pw, confirm, error, h('div', { class: 'form-actions' }, back, submit));
	form.onsubmit = async e => {
		e.preventDefault();
		const password = pw.input.value;
		if (password.length < 8 || password != confirm.input.value)
			return error.textContent = tr('Use matching passwords of at least 8 characters.', 'Masukkan kata laluan sepadan sekurang-kurangnya 8 aksara.');
		if (submit.disabled) return;
		for (const el of app.querySelectorAll('button, input')) el.disabled = true;
		const result = await factorySession(id => call('luci', 'setPassword', { username: 'root', password }, id)).catch(() => null);
		if (!result?.result || !await login(password)) {
			app.replaceChildren(loginView(tr('Could not verify the new password. Log in to continue.', 'Kata laluan baharu tidak dapat disahkan. Log masuk untuk meneruskan.')));
			return;
		}
		advanced = manual;
		sessionStorage.setItem('ideas-advanced', manual ? '1' : '0');
		start(true).catch(fail);
	};
	pw.input.value = password;
	confirm.input.value = confirmation;
	setupCard(form, () => createPassword(manual, pw.input.value, confirm.input.value));
	pw.input.focus();
}

function loginView(error) {
	const pw = h('input', { 'aria-label': t('login_pw'), type: 'password', name: 'password', class: 'grow min-w-0', placeholder: t('login_pw_ph'), autocomplete: 'current-password', autofocus: true });
	const form = h('form', { class: 'sign-in card bg-base-100 border border-base-300 w-full max-w-sm' },
		h('div', { class: 'card-body gap-4' },
			h('div', { class: 'flex items-center justify-between' }, logo('h-10 w-auto'), langButton('btn btn-ghost btn-sm')),
			h('p', { class: 'text-sm opacity-70' }, t('login_sub')),
			h('fieldset', { class: 'fieldset' },
				h('legend', { class: 'fieldset-legend' }, t('login_pw')),
				h('label', { class: 'input w-full' }, pw,
					passwordButton(pw, tr('Show password', 'Papar kata laluan'))),
				h('p', { class: 'label text-xs whitespace-normal' }, t('login_hint'))),
			error && h('div', { role: 'alert', class: 'alert alert-error alert-soft text-sm' }, icon('bad'), error),
			h('button', { class: 'btn btn-primary w-full' }, t('login_btn')),
			h('p', { class: 'text-center text-xs opacity-70' }, 'Skyworth GN630V · Public Edition')));
	form.addEventListener('submit', async e => {
		e.preventDefault();
		form.querySelector('.btn-primary').classList.add('btn-disabled');
		if (!pw.value && await factorySession()) return welcome();
		if (await login(pw.value)) {
			advanced = false;
			sessionStorage.removeItem('ideas-advanced');
			sessionStorage.removeItem('alphawrt-setup-offered');
			start().catch(fail);
		}
		else
			app.replaceChildren(loginView(t('login_err')));
	});
	return h('div', { class: 'login-screen min-h-dvh flex flex-col' },
		h('main', { class: 'flex-1 grid place-items-center p-4' }, form),
		h('footer', { class: 'p-4 text-center text-xs opacity-70' }, 'IDEAS WRT by ',
			projectLink()));
}

/* More (phone): everything the dock has no room for */
const more = {
	get title() { return t('nav_more'); },
	render(main) {
		main.append(h('h1', { class: 'text-2xl font-bold' }, t('nav_more')),
			h('ul', { class: 'menu w-full bg-base-100 rounded-box border border-base-300 text-base' },
				nav().filter(n => !dock().includes(n[0])).map(([ id, label, ic ]) => h('li', {}, h('a', { href: `#/${id}` }, icon(ic), label))),
				advanced && h('li', {}, h('a', { href: LUCI }, icon('external'), t('advanced_luci'))),
				h('li', {}, h('a', { href: '#/logout' }, icon('logout'), t('logout')))));
	}
};

/* A bookmark must not open technical controls in Basic. */
function advancedPrompt(main, page) {
	main.append(h('h1', { class: 'text-2xl font-bold' }, tr('Advanced settings', 'Tetapan lanjutan')),
		h('p', {}, tr('Switch to Advanced to open this page.', 'Tukar ke mod Lanjutan untuk membuka halaman ini.')),
		h('button', { class: 'btn btn-primary', onclick: () => switchMode(true, page) }, tr('Open Advanced', 'Buka mod Lanjutan')));
}

let pageEvents;
async function show() {
	clearInterval(timer);
	pageEvents?.abort();
	pageEvents = new AbortController();
	const { signal } = pageEvents;
	const raw = route();
	if (raw == 'pihole') history.replaceState(null, '', '#/dns');
	const page = raw == 'pihole' ? 'dns' : raw == 'network' ? 'lan' : advanced && raw == 'setup' ? 'manual' : raw;
	if (page == 'logout') {
		advanced = false;
		sessionStorage.removeItem('ideas-advanced');
		await logout();
		location.hash = '#/home';
		return app.replaceChildren(loginView());
	}

	const main = h('main', { class: 'mx-auto max-w-5xl px-4 pt-4 pb-28 lg:px-8 lg:py-8 space-y-4', id: 'main' });
	const spinner = h('span', { class: 'loading loading-spinner loading-md text-primary block mx-auto my-16', 'aria-label': 'Loading' });
	main.append(spinner);
	main.addEventListener('input', e => {
		if (e.target.type != 'search') main.dataset.edited = '1';
	});
	if (page != 'setup' && page != 'manual') onboarding = false;
	if (onboarding && page == 'setup') {
		main.prepend(h('div', { class: 'quick-title' }, logo('h-10 w-auto'), langButton()));
		app.replaceChildren(main, h('footer', { class: 'text-center text-sm p-4' }, projectLink()));
	} else app.replaceChildren(shell(page == 'manual' ? 'setup' : page, main));
	window.scrollTo(0, 0);
	try {
		if (!advanced && (page == 'manual' || navAdvanced().some(([ id ]) => id == page && id != 'dns'))) {
			spinner.remove();
			document.title = t('sec_advanced') + ' · IDEAS WRT';
			return advancedPrompt(main, page);
		}
		const name = ['lan', 'wan'].includes(page) ? 'network' : page == 'setup' ? 'guide' : page == 'manual' ? 'setup' : PAGES.includes(page) ? page : 'home';
		const mod = page == 'more' ? more : (await import(`./pages/${name}.js?v=0.3.0`)).default;
		if (!main.isConnected) return;
		document.title = `${allNav().find(([ id ]) => id == page)?.[1] || mod.title} · IDEAS WRT`;
		const tick = await mod.render(main, { uci, call, page, signal, advanced, switchMode, hasWifi: hasWifi() });
		if (!main.isConnected) return;
		spinner.remove();
		if (typeof tick == 'function')
			timer = setInterval(() => { if (!document.hidden) tick().catch(fail); }, 5000);
	}
	catch (e) { spinner.remove(); if (main.isConnected) fail(e); }
}

function fail(e) {
	clearInterval(timer);
	if (e instanceof AuthError) {
		forget();
		return entry();
	}
	console.error(e);
	document.getElementById('main')?.append(h('div', { role: 'alert', class: 'alert alert-error alert-soft' }, icon('bad'), `Something went wrong: ${e.message}`));
}

/*
 * A bridge-mode box has no Internet, so no NTP: its clock drifts or restarts
 * from the last saved time (often a day off), and event times go wrong. Set it
 * from this browser when it's more than 5 minutes off, as LuCI's "Sync with
 * browser" button does. system.info's localtime is the box's local time in
 * epoch seconds, so compare it with the browser's local time; setLocaltime
 * takes UTC epoch seconds.
 */
async function syncClock() {
	if (uci.get('alphawrt', 'setup', 'mode') != 'bridge') return;
	const box = (await call('system', 'info').catch(() => ({}))).localtime, now = Math.floor(Date.now() / 1000);
	if (box && Math.abs(box - (now - new Date().getTimezoneOffset() * 60)) > 300)
		await call('luci', 'setLocaltime', { localtime: now }).catch(() => {});
}

async function start(fresh = false) {
	loadOtaStatus();
	await uci.load('alphawrt', 'network', 'wireless', 'dhcp');
	syncClock();
	const unfinished = uci.get('alphawrt', 'setup', 'done') == '0';
	if (fresh || (unfinished && (route() == 'setup' || !sessionStorage.getItem('alphawrt-setup-offered')))) {
		onboarding = true;
		sessionStorage.setItem('alphawrt-setup-offered', '1');
		history.replaceState(null, '', advanced ? '#/manual' : '#/setup');
	}
	show();
}

app.addEventListener('click', e => {
	const link = e.target.closest('a');
	if (e.defaultPrevented || !link || link.target == '_blank' || e.ctrlKey || e.metaKey || e.shiftKey) return;
	if (link.href != location.href && !discardEdits()) e.preventDefault();
});
addEventListener('hashchange', () => loggedIn() && show());
function entry() {
	app.replaceChildren(h('div', { class: 'min-h-dvh grid place-items-center' },
		h('span', { class: 'loading loading-spinner text-primary', role: 'status', 'aria-label': t('nav_setup') })));
	return factorySession().then(first => first ? welcome() : app.replaceChildren(loginView()));
}

if (loggedIn())
	start().catch(fail);
else entry();
