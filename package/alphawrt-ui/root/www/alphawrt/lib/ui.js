/*
 * Building blocks for the pages: an h() element helper, inline icons, the
 * logo, and the daisyUI pieces every page uses. Class names are written out
 * whole so ui/build.sh keeps them (see ui/input.css).
 */

export function h(tag, attrs, ...kids) {
	const el = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs || {})) {
		if (v == null || v === false) continue;
		if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
		else if (k == 'style') el.style.cssText = v;
		else el.setAttribute(k, v === true ? '' : v);
	}
	el.append(...kids.flat(Infinity).filter(c => c != null && c !== false).map(c => c.nodeType ? c : String(c)));
	return el;
}

export const ICONS = {
	socket: 'M2 4h20v13h-5v3H7v-3H2ZM6 4v5m3-5v5m3-5v5m3-5v5m3-5v5',
	download: 'M12 3v12m-5-5 5 5 5-5M3 15v5h18v-5',
	upload: 'M12 16V3M6 9l6-6 6 6M3 15v5h18v-5',
	backup: 'M4 3h13l4 4v14H4zM8 3v6h8V3M8 21v-7h9v7',
	search: 'M3 10a7 7 0 1 0 14 0 7 7 0 1 0-14 0M15.5 15.5 21 21',
	clock: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 7v5l3 2',
	split: 'M2 12h6l5-7h9M8 12h14M8 12l5 7h9',
	hidden: 'M3 3l18 18M9.8 5.2C16 4 21 10 22 12l-3 4M6 7l-4 5s4 7 10 7l4-.8M9 10a3 3 0 0 0 4 4',
	restart: 'M20 10a8 8 0 1 1-3-5l3 3M20 3v5h-5',

	home: 'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4',
	wifi: 'M2 8a16 16 0 0 1 20 0M5 11.5a11 11 0 0 1 14 0M8 15a6 6 0 0 1 8 0M12 19h.01',
	devices: 'M11 16H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v1M6 20h5m-2-4v4M15 10h7v11h-7zM18 18h1',
	more: 'M5 12h.01M12 12h.01M19 12h.01',
	fibre: 'M3 4h5v5H3zM16 15h5v5h-5zM8 6.5h8a3 3 0 0 1 0 6H8a2.5 2.5 0 0 0 0 5h8',
	globe: 'M2.5 12a9.5 9.5 0 1 0 19 0 9.5 9.5 0 1 0-19 0M2.5 12h19M12 2.5C6.4 6 6.4 18 12 21.5 17.6 18 17.6 6 12 2.5Z',
	box: 'M4 13h16a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2ZM6 16.5h.1M10 16.5h.1M5 13 3 5M19 13l2-8M9 7q3-3 6 0M12 10h.01',
	vpn: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z',
	phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2',
	speed: 'M4 17a8 8 0 1 1 16 0M12 17l4-5M12 17h.01',
	sun: 'M12 3v2M12 19v2M5.6 5.6 7 7M17 17l1.4 1.4M3 12h2M19 12h2M5.6 18.4 7 17M17 7l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
	moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
	auto: 'M4 4h16a1 1 0 0 1 1 1v11H3V5a1 1 0 0 1 1-1ZM12 16v4M8 20h8',
	block: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM5.6 5.6l12.8 12.8',
	system: 'M3 6h4m4 0h10M3 12h11m4 0h3M3 18h4m4 0h10M7 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0M14 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
	wand: 'M9 4H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3M9 2h6v5H9zM8 14l3 3 5-6',
	external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
	logout: 'M10 4H4v16h6M16 7l5 5-5 5M21 12H9',
	ok: 'M5 12l5 5 9-10',
	warn: 'M12 3l10 18H2zM12 10v4M12 17h.01',
	bad: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9 9l6 6M15 9l-6 6',
	off: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8 12h8',
	info: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8h.01',
	cable: 'M4 5h16v14H4zM8 9v5h2v2h4v-2h2V9Z',
	chevron: 'M9 6l6 6-6 6',
	eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
	key: 'M13 13a6 6 0 1 0-2-2l-8 8v3h4v-3h3v-3zM17 7h.01',
	qr: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM21 14v3M14 21h3M21 21h.01',
	trash: 'M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
	plus: 'M12 5v14M5 12h14',
	copy: 'M8 4v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7.242a2 2 0 0 0-.602-1.43L16.083 2.57A2 2 0 0 0 14.685 2H10a2 2 0 0 0-2 2zM16 18v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h2',
	activity: 'M3 12h4l3-7 4 14 3-7h4',
	terminal: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM7 9l3 3-3 3M12 15h5',
	gauge: 'M4 17a8 8 0 1 1 16 0M12 17l4-5M12 17h.01',
	scan: 'M12 12h.01M8.5 8.5a5 5 0 0 1 7 0M15.5 15.5a5 5 0 0 1-7 0M5 5a10 10 0 0 1 14 0M19 19a10 10 0 0 1-14 0',
	calendar: 'M4 6h16v14H4zM8 3v4M16 3v4M4 10h16',
	shield: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6zM9.5 12l2 2 3.5-4',
	phone_dev: 'M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM11 18h2',
	laptop: 'M4 6h16v10H4zM2 19h20',
	tv: 'M3 6h18v11H3zM8 20h8M12 17v3'
};

export function icon(name, cls = 'size-5 shrink-0') {
	const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
	for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', class: cls, 'aria-hidden': 'true', fill: 'none',
		stroke: 'currentColor', 'stroke-width': name == 'more' ? 3 : 1.85, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }))
		s.setAttribute(k, v);
	p.setAttribute('d', ICONS[name]);
	s.append(p);
	return s;
}

const LOCKUP = '<svg viewBox="9 0 254 64" role="img" aria-label="IDEAS WRT"><g transform="translate(0 2) scale(0.25)"><rect class="ideas-dot" x="44" y="40" width="34" height="34"/><path class="ideas-mark" d="M44,86 H78 V127 H131.86 A31,31 0 0,0 131.86,153 H78 V200 H44 Z"/><path class="ideas-mark" d="M186,40 H220 V200 H186 V194.07 A60,60 0 0,1 104.58,163 H139.22 A31,31 0 1,0 139.22,117 H104.58 A60,60 0 0,1 186,85.93 Z"/></g><text class="ideas-word" x="72" y="42" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="34" font-weight="800" letter-spacing="-0.8">IDEAS</text><rect class="ideas-pill" x="184" y="14" width="76" height="34" rx="8"/><text class="ideas-pill-text" x="222" y="38" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="22" font-weight="800" letter-spacing="0.8">WRT</text></svg>';
export function logo(cls) {
	const t = document.createElement('template');
	t.innerHTML = LOCKUP;
	t.content.firstElementChild.setAttribute('class', cls);
	return t.content.firstElementChild;
}

export function passwordButton(input, label) {
	const button = h('button', { type: 'button', class: 'password-reveal', 'aria-label': label, 'aria-pressed': 'false',
		onclick: () => {
			const visible = input.type == 'password';
			input.type = visible ? 'text' : 'password';
			button.setAttribute('aria-pressed', String(visible));
			button.replaceChildren(icon(visible ? 'hidden' : 'eye'));
		}
	}, icon('eye'));
	return button;
}

/* level → [ badge class, alert class, icon ]: colour always comes with a word and an icon */
const LEVEL = {
	ok: [ 'badge-success', 'alert-success', 'ok' ],
	warn: [ 'badge-warning', 'alert-warning', 'warn' ],
	bad: [ 'badge-error', 'alert-error', 'bad' ],
	off: [ 'badge-neutral', 'alert-info', 'off' ]
};

export function badge(level, text) {
	return h('span', { class: `badge badge-soft ${LEVEL[level][0]} gap-1 whitespace-nowrap` }, icon(LEVEL[level][2], 'size-3.5'), text);
}

export function alert(level, title, text, action) {
	return h('div', { role: level == 'bad' ? 'alert' : 'status', class: `alert alert-soft ${LEVEL[level][1]} items-start` },
		icon(level == 'off' ? 'info' : LEVEL[level][2], 'size-6 shrink-0'),
		h('div', { class: 'space-y-1' },
			h('div', { class: 'font-bold text-base' }, title),
			text && h('div', { class: 'text-sm' }, text),
			action));
}

/* label / value pairs; falsy rows are skipped */
export function rows(list, cls = '') {
	return h('dl', { class: `grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2.5 text-sm ${cls}` }, list.filter(Boolean).map(r => [
		h('dt', { class: 'opacity-70' }, r[0]),
		h('dd', { class: 'text-right break-words font-medium' }, r[1])
	]));
}

export function card(ic, title, status, body, link) {
	return h('section', { class: 'card bg-base-100 border border-base-300' },
		h('div', { class: 'card-body gap-4 p-5' },
			h('div', { class: 'section-title flex items-center gap-2' },
				h('span', { class: 'shrink-0 text-primary' }, icon(ic)),
				h('h2', { class: 'card-title text-base flex-1' }, title),
				status),
			body,
			link && h('div', { class: 'card-actions justify-end mt-auto' },
				h('a', { href: link[1], class: 'btn btn-ghost btn-sm text-primary' }, link[0], icon('chevron', 'size-4')))));
}

/* Keep field values when switching sections. Remember the selected section on save. */
export function sections(label, groups, initialCard) {
	const panels = groups.map(([, ...cards]) => h('div', { class: 'settings-panel' }, cards));
	const buttons = groups.map(([ name ], i) => h('button', { type: 'button', onclick: () => select(i) }, name));
	const key = 'ideas-panel-' + location.hash;
	function select(index) {
		for (const [ i, panel ] of panels.entries()) {
			panel.hidden = i != index;
			buttons[i].setAttribute('aria-pressed', String(i == index));
		}
		sessionStorage.setItem(key, String(index));
	}
	panels.forEach((panel, i) => panel.addEventListener('reveal-card', () => select(i)));
	const index = initialCard ? panels.findIndex(p => p.contains(initialCard)) : Number(sessionStorage.getItem(key));
	select(panels[index] ? index : 0);
	return h('div', {}, h('div', { class: 'settings-tabs', role: 'group', 'aria-label': label }, buttons), panels);
}

/* Preserve the installed version, including legacy images. */
export const family = /^(?:AlphaWRT|IDEAS[ -]?WRT)(?=[ -]|$)/i;
export function firmwareName(release = {}) {
	const name = release.description || [ release.distribution, release.version ].filter(Boolean).join(' ');
	return name.replace(/ r\d+.*$/, '').replace(family, 'IDEASWRT') || '—';
}

export function fmtTime(s) {
	const d = Math.floor(s / 86400), hr = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
	if (document.documentElement.lang == 'ms')
		return d ? `${d} hari ${hr} jam` : hr ? `${hr} jam ${m} min` : `${m} min`;
	return d ? `${d} d ${hr} h` : hr ? `${hr} h ${m} min` : `${m} min`;
}

export function portName(p) { return p ? p.replace(/^lan(\d+)$/, 'LAN $1') : '?'; }

/* --- forms and dialogs --- */

/* a labelled input; o: { type, value, hint, placeholder, autocomplete, password } */
export function field(label, o = {}) {
	const input = h('input', { 'aria-label': label, type: o.password ? 'password' : o.type || 'text', value: o.value ?? '', placeholder: o.placeholder,
		autocomplete: o.autocomplete || 'off', spellcheck: 'false', class: o.password ? 'grow min-w-0' : 'input w-full',
		maxlength: o.maxlength, required: o.required });
	const ctl = !o.password ? input : h('label', { class: 'input w-full' }, input,
		passwordButton(input, document.documentElement.lang == 'ms' ? 'Papar kata laluan' : 'Show password'));
	const el = h('fieldset', { class: 'fieldset' }, h('legend', { class: 'fieldset-legend text-sm' }, label), ctl,
		o.hint && h('p', { class: 'label text-xs whitespace-normal leading-snug' }, o.hint));
	el.input = input;
	return el;
}

export function toggle(label, checked, hint) {
	const input = h('input', { type: 'checkbox', class: 'toggle toggle-primary mt-0.5', checked });
	const el = h('label', { class: 'flex items-start gap-3 py-1 cursor-pointer' }, input,
		h('span', {}, h('span', { class: 'font-medium' }, label), hint && h('span', { class: 'block text-sm opacity-70' }, hint)));
	el.input = input;
	return el;
}

/* modal(title, body, buttons): buttons are [ label, class, value ]; resolves with the value (null on Esc) */
export function modal(title, body, buttons = [ [ 'OK', 'btn-primary', true ] ]) {
	return new Promise(resolve => {
		const dlg = h('dialog', { class: 'modal modal-bottom sm:modal-middle' },
			h('div', { class: 'modal-box' },
				title && h('h3', { class: 'text-lg font-bold mb-3' }, title),
				body,
				buttons.length > 0 && h('div', { class: 'modal-action' }, buttons.map(([ label, cls, value ]) =>
					h('button', { type: 'button', class: `btn ${cls || ''}`, onclick: () => { dlg.close(); resolve(value); } }, label)))));
		dlg.addEventListener('close', () => { dlg.remove(); resolve(null); });
		document.body.append(dlg);
		dlg.showModal();
	});
}

/* a modal with a spinner and no buttons; returns { close, text(msg) } */
export function busy(title, text) {
	const p = h('p', { class: 'text-sm opacity-80' }, text);
	const dlg = h('dialog', { class: 'modal' }, h('div', { class: 'modal-box text-center' },
		h('span', { class: 'loading loading-spinner loading-lg text-primary' }),
		h('h3', { class: 'text-lg font-bold mt-4' }, title), p));
	dlg.addEventListener('cancel', e => e.preventDefault());
	document.body.append(dlg);
	dlg.showModal();
	return { close: () => { dlg.close(); dlg.remove(); }, text: t => { p.textContent = t; } };
}

export function toast(level, text) {
	document.querySelector('body > .toast')?.remove();
	const cls = { ok: 'alert-success', warn: 'alert-warning', bad: 'alert-error' }[level];
	const el = h('div', { class: 'toast toast-top toast-center z-50' }, h('div', { role: 'status', class: `alert ${cls}` }, icon({ ok: 'ok', warn: 'warn', bad: 'bad' }[level]), text));
	document.body.append(el);
	setTimeout(() => el.remove(), 4000);
}

/* draw the current page again (after a save) */
export const redraw = () => dispatchEvent(new HashChangeEvent('hashchange'));

/* a labelled select; options: [ [ value, label ] ] */
export function choice(label, options, value) {
	const sel = h('select', { 'aria-label': label, class: 'select w-full' }, options.map(([ v, l ]) => h('option', { value: v, selected: v == value }, l)));
	const el = h('fieldset', { class: 'fieldset' }, h('legend', { class: 'fieldset-legend text-sm' }, label), sel);
	el.input = sel;
	return el;
}
