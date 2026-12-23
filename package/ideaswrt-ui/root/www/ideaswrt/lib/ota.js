/* Share the cached ubus status across pages. Loading the UI never triggers a live check. */
import { h, card, icon, rows, modal, busy } from './ui.js';
import { call, maybe, AuthError } from './rpc.js';
import { t, tr } from './i18n.js';

export const OTA_PATH = '#/system/firmware';
let status, phase, error, detail, generation = 0;
const pendingKey = 'ideas-public-upgrade';
const available = () => status?.configured === true && status.update_available === true &&
	status.comparison == 'newer' && /^[a-f0-9]{64}$/.test(status.manifest_id) && !!status.latest;
const running = data => ['starting', 'downloading', 'verifying', 'installing'].includes(data?.stage);
const failures = {
	download_failed: 'ota_download_failed', checksum_failed: 'ota_checksum_failed',
	incompatible: 'ota_incompatible', install_failed: 'ota_install_failed', changed: 'ota_changed',
	invalid_manifest: 'ota_invalid', busy: 'ota_busy'
};

export function otaLink() {
	return h('a', { class: 'ota-link', href: OTA_PATH, hidden: !available(), title: t('ota_available'),
		onclick(e) {
			if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
			const card = document.getElementById('firmware-update');
			if (!card) return;
			e.preventDefault();
			card.dispatchEvent(new Event('reveal-card', { bubbles: true }));
			card.focus({ preventScroll: true });
			card.scrollIntoView({ block: 'start' });
		} },
		h('span', { class: 'badge badge-accent badge-sm font-semibold' }, icon('download', 'size-4'), h('span', {}, t('ota_available'))));
}

function refresh() {
	const link = document.querySelector('.ota-link');
	if (link) link.hidden = !available();
	const panel = document.querySelector('#firmware-update .ota-panel');
	if (panel) paint(panel);
}

export function loadOtaStatus() {
	status = null;
	return read(false);
}

async function read(live) {
	const request = ++generation;
	phase = live ? 'checking' : 'loading';
	error = detail = null;
	refresh();
	try {
		const result = live ? await call('ideas.ota', 'check') : await maybe('ideas.ota', 'status');
		if (request != generation) return;
		if (result.ok === true) {
			status = result;
			const target = sessionStorage.getItem(pendingKey);
			if (target && !running(result)) {
				sessionStorage.removeItem(pendingKey);
				if (target != result.current) error = failures[result.stage] || 'ota_mismatch';
			}
		}
		else {
			error = live ? 'ota_failed' : 'ota_offline';
			detail = failures[result.error] ? t(failures[result.error]) : result.error;
		}
	} catch {
		if (request == generation) error = live ? 'ota_failed' : 'ota_offline';
	} finally {
		if (request == generation) {
			phase = null;
			refresh();
			if (live && document.activeElement == document.body)
				document.querySelector('#firmware-update .ota-actions button')?.focus({ preventScroll: true });
		}
	}
}

function paint(panel) {
	const checking = phase == 'checking';
	const pending = !!phase || running(status);
	const data = status || {};
	const message = error ? t(error) : checking ? t('ota_checking') : phase == 'loading' ? t('ota_loading')
		: running(data) ? t('ota_installing') : data.configured === false ? t('ota_disabled')
		: data.comparison == 'older' ? t('ota_older') : !data.latest ? t('ota_unknown') : available() ? t('ota_available') : t('ota_ok');
	const check = h('button', { type: 'button', class: 'btn btn-sm btn-outline btn-primary', disabled: pending || data.configured === false,
		onclick: () => read(true) },
		checking ? h('span', { class: 'loading loading-spinner loading-sm' }) : icon('restart', 'size-4'),
		t(checking ? 'ota_checking' : 'ota_check'));
	const upgrade = h('button', { type: 'button', class: 'btn btn-sm btn-primary', disabled: pending || !available() || !!error,
		onclick: confirmUpgrade }, t('ota_upgrade'));
	panel.setAttribute('aria-busy', String(pending));
	panel.replaceChildren(
		h('div', { class: 'ota-state', role: error ? 'alert' : 'status' },
			icon(error ? 'warn' : checking || available() || !data.latest ? 'info' : 'ok', 'size-5 shrink-0'),
			h('div', {}, message, detail && h('div', { class: 'mt-1 font-normal' }, String(detail)))),
		rows([
			[ t('ota_current'), data.current || '—' ],
			[ t('ota_latest'), data.latest || '—' ],
			[ t('ota_released'), data.released || '—' ]
		]),
		h('div', { class: 'ota-notes' }, h('h3', { class: 'font-semibold' }, t('ota_notes')),
			h('div', { class: 'whitespace-pre-wrap' }, String(data.notes || '—'))),
		h('div', { class: 'ota-actions' }, check, upgrade)
	);
}

export function otaCard() {
	const panel = h('div', { class: 'ota-panel' });
	paint(panel);
	const el = card('download', t('ota_title'), null, panel);
	el.id = 'firmware-update';
	el.tabIndex = -1;
	el.querySelector('.section-title').append(h('span', { class: 'ota-source' }, tr('Public channel', 'Saluran awam')));
	return el;
}

async function confirmUpgrade() {
	if (phase || running(status) || !available() || error) return;
	const request = generation;
	phase = 'confirming';
	refresh();
	const ok = await modal(t('ota_confirm'), h('div', { class: 'space-y-4 text-sm' },
		rows([ [ t('ota_current'), status.current || '—' ], [ t('ota_latest'), status.latest ] ]),
		h('p', {}, t('ota_preserve')),
		h('div', { class: 'ota-state' }, icon('warn', 'size-5 shrink-0'), t('ota_warning'))),
		[ [ t('ota_cancel'), 'btn-ghost', false ], [ t('ota_upgrade'), 'btn-primary', true ] ]);
	if (request != generation) return;
	if (!ok) {
		phase = null;
		refresh();
		document.querySelector('#firmware-update .ota-actions button:last-child')?.focus({ preventScroll: true });
		return;
	}

	const dialog = busy(t('ota_installing'), t('ota_progress'));
	phase = 'installing';
	try {
		sessionStorage.setItem(pendingKey, status.latest);
		const result = await call('ideas.ota', 'upgrade', { manifest_id: status.manifest_id });
		if (result.started !== true) {
			sessionStorage.removeItem(pendingKey);
			error = 'ota_start_failed';
			detail = failures[result.error] ? t(failures[result.error]) : result.error;
		} else {
			error = await reconnect(dialog, status.manifest_id);
			if (!error) location.reload();
			else if (error != 'ota_timeout') sessionStorage.removeItem(pendingKey);
		}
	} catch {
		// The request may have reached the router. Never retry an upgrade automatically.
		error = 'ota_uncertain';
	} finally {
		dialog.close();
		phase = null;
		refresh();
	}
}

/* A running HTTP server during download is not evidence of a completed reboot. */
async function reconnect(dialog, id) {
	let offline = false;
	const deadline = Date.now() + 6 * 60 * 1000;
	while (Date.now() < deadline) {
		await new Promise(resolve => setTimeout(resolve, 5000));
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 4000);
		try {
			const response = await fetch('/ideaswrt/favicon.svg?' + Date.now(), { cache: 'no-store', signal: controller.signal });
			if (response.ok) {
				if (offline) return null;
				const job = await maybe('ideas.ota', 'status', {}, null);
				if (job?.job == id && failures[job.stage]) return failures[job.stage];
				if (job?.job == id && job.stage == 'installing') dialog.text(t('ota_reconnect'));
			}
			if (!response.ok) offline = true;
		} catch (e) {
			if (!(e instanceof AuthError)) offline = true;
		} finally {
			clearTimeout(timeout);
		}
		if (offline) dialog.text(t('ota_reconnect'));
	}
	return 'ota_timeout';
}
