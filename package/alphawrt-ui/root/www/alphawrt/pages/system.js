/*
 * System: the box, admin password, firmware update, the two flash banks,
 * backup and restore, restart. Online updates use ideas.ota. Local files
 * use the cgi-io upload and the flash wrapper with image checks.
 */
import { h, firmwareName, family, sections, icon, rows, card, field, toggle, modal, busy, toast, redraw, fmtTime } from '../lib/ui.js';
import { call, maybe, upload, sessionId } from '../lib/rpc.js';
import { awaitReconnect } from '../lib/apply.js';
import { t, tr } from '../lib/i18n.js';
import { otaCard, OTA_PATH } from '../lib/ota.js';
import { usage } from '../lib/stats.js';

const FW = '/tmp/firmware.bin', BACKUP = '/tmp/backup.tar.gz';
const exec = (command, params) => call('file', 'exec', { command, params });
/* every manual flash and restore goes through this wrapper: fixed verbs, checks first, never --force (issue 0005) */
const flash = verb => exec('/usr/libexec/alphawrt-ui/flash', [ verb ]);
const mb = n => `${(n / 1048576).toFixed(1)} MB`;

/* what a bank holds, as alphawrt-bootbank reports it ("AlphaWRT-r37113+…" or a stock version) */
function bankLabel(holds) {
	if (!holds || holds == 'no bootable image') return 'Empty (no firmware)';
	return family.test(holds) ? holds.replace(family, 'IDEASWRT') : `Stock firmware ${holds}`;
}

async function restart(title = 'Restart the box?', text = 'Internet and Wi-Fi go away for about a minute.') {
	if (!await modal(title, h('p', {}, text), [ [ tr('Cancel', 'Batal'), 'btn-ghost', false ], [ tr('Restart', 'Mula semula'), 'btn-warning', true ] ]))
		return;
	await call('system', 'reboot').catch(() => {});
	awaitReconnect(busy('Restarting', 'This page comes back by itself when the box is up again.'));
}

/* pick a file with a hidden input; resolves with the File or null */
function pickFile(accept) {
	return new Promise(resolve => {
		const i = h('input', { type: 'file', accept, class: 'hidden' });
		i.addEventListener('change', () => { resolve(i.files[0] || null); i.remove(); });
		i.addEventListener('cancel', () => { resolve(null); i.remove(); });
		document.body.append(i);
		i.click();
	});
}

export default {
	get title() { return t('nav_system'); },

	async render(main, { advanced }) {
		const warning = tr('Wi-Fi and internet access will stop for about a minute.', 'Wi-Fi dan internet akan terputus selama kira-kira seminit.');
		const restartCard = card('restart', tr('Restart router', 'Mulakan semula router'), null,
			h('div', {}, h('p', {}, warning),
				h('div', { class: 'card-actions justify-end mt-3' }, h('button', { class: 'btn btn-outline',
					onclick: () => restart(tr('Restart router?', 'Mulakan semula router?'), warning) }, tr('Restart', 'Mula semula')))));
		if (!advanced) {
			main.append(h('h1', {}, 'Router'), h('div', { class: 'basic-settings' }, otaCard(), this.password(), restartCard));
			return;
		}
		const [ board, banks ] = await Promise.all([ maybe('system', 'board'), maybe('alphawrt', 'banks') ]);
		const ota = otaCard();
		const u = usage([ [ 'Firmware', firmwareName(board.release) ], [ 'Model', board.model || '—' ] ]);

		main.append(h('h1', {}, this.title), sections(this.title, [
			[ t('tab_status'), card('box', tr('Router status & telemetry', 'Status & telemetri router'), null, u.el), restartCard ],
			[ tr('Password', 'Kata laluan'), this.password() ],
			[ 'Firmware', ota, this.firmware(banks), banks.a != null && this.banks(banks) ],
			[ tr('Backup & Reset', 'Sandaran & Tetapan Semula'), this.backup(), this.factoryReset() ]
		], location.hash == OTA_PATH ? ota : null));

		const tick = u.tick;
		await tick();
		setTimeout(() => { if (main.isConnected) tick().catch(() => {}); }, 1000);
		return tick;
	},

	password() {
		const pw1 = field(tr('New password', 'Kata laluan baharu'), { password: true, autocomplete: 'new-password', hint: tr('At least 8 characters. This changes your router login, not your Wi-Fi password.', 'Sekurang-kurangnya 8 aksara. Kata laluan Wi-Fi tidak berubah.') });
		const pw2 = field(tr('Type it again', 'Sahkan kata laluan'), { password: true, autocomplete: 'new-password' });
		const go = async () => {
			const a = pw1.input.value;
			if (a.length < 8) return toast('warn', tr('The password needs at least 8 characters.', 'Kata laluan mesti sekurang-kurangnya 8 aksara.'));
			if (a != pw2.input.value) return toast('warn', tr('The two passwords don’t match.', 'Kata laluan tidak sepadan.'));
			const r = await call('luci', 'setPassword', { username: 'root', password: a }).catch(() => ({}));
			toast(r.result ? 'ok' : 'bad', r.result ? tr('Password changed.', 'Kata laluan ditukar.') : tr('Changing the password failed.', 'Gagal menukar kata laluan.'));
			if (r.result) { pw1.input.value = pw2.input.value = ''; delete pw1.closest('main')?.dataset.edited; }
		};
		return card('key', tr('Admin password', 'Kata laluan pentadbir'), null, h('div', {}, pw1, pw2,
			h('div', { class: 'card-actions justify-end mt-3' }, h('button', { class: 'btn btn-primary btn-sm', onclick: go }, tr('Change password', 'Tukar kata laluan')))));
	},

	firmware(banks) {
		const go = async () => {
			const file = await pickFile('.bin,.itb,.img');
			if (!file) return;
			const b = busy('Checking the firmware', `Uploading ${file.name} (${mb(file.size)})…`);
			let up, valid, test;
			try {
				up = await upload(FW, file);
				b.text('Checking that it fits this box…');
				valid = await call('system', 'validate_firmware_image', { path: FW }).catch(() => ({ valid: false }));
				test = await flash('test').catch(e => ({ code: 1, stderr: e.message }));
			}
			catch (e) { b.close(); return toast('bad', e.message); }
			b.close();

			if (!valid.valid || test.code != 0) {
				await call('file', 'remove', { path: FW }).catch(() => {});
				return modal('This firmware can’t be installed', h('div', { class: 'space-y-2 text-sm' },
					h('p', {}, 'It isn’t a sysupgrade image for the Skyworth GN630V. Use the file named …gn630v…sysupgrade.bin from the IDEASWRT release.'),
					test.stderr && h('pre', { class: 'text-xs whitespace-pre-wrap opacity-70' }, test.stderr)));
			}

			const keep = toggle('Keep my settings', valid.allow_backup !== false, 'Internet login, Wi-Fi, passwords and fibre identity stay as they are.');
			if (valid.allow_backup === false) keep.input.disabled = true;
			const ok = await modal('Install this firmware?', h('div', { class: 'space-y-3 text-sm' },
				rows([ [ 'File', file.name ], [ 'Size', mb(up.size || file.size) ], up.sha256sum && [ 'SHA256', h('span', { class: 'font-mono text-xs break-all' }, up.sha256sum) ] ]),
				h('p', {}, `It replaces IDEASWRT in bank ${(banks.running || '?').toUpperCase()}. The other bank stays as it is.`),
				keep,
				h('div', { role: 'alert', class: 'alert alert-soft alert-warning' }, icon('warn'), 'Don’t switch the box off while it installs (about 3 minutes).')),
				[ [ tr('Cancel', 'Batal'), 'btn-ghost', false ], [ 'Install', 'btn-warning', true ] ]);
			if (!ok) return call('file', 'remove', { path: FW }).catch(() => {});

			const w = busy('Installing the firmware', 'Don’t switch the box off. This page comes back by itself when it’s done.');
			/* sysupgrade never answers: the box goes down while it runs */
			flash(keep.input.checked ? 'keep' : 'fresh').catch(() => {});
			awaitReconnect(w, 90000);
		};
		return card('upload', t('ota_manual'), null, h('div', {},
			h('p', { class: 'text-sm opacity-80' }, tr('Choose a compatible sysupgrade file. Review it before installing.', 'Pilih fail sysupgrade yang serasi. Semak fail sebelum pemasangan.')),
			h('div', { class: 'card-actions justify-end mt-3' }, h('button', { class: 'btn btn-primary btn-sm', onclick: go }, tr('Choose firmware file…', 'Pilih fail firmware…')))));
	},

	banks(banks) {
		const choose = async b => {
			const r = await call('alphawrt', 'set_bank', { bank: b }).catch(e => ({ ok: false, message: e.message }));
			if (!r.ok) return toast('bad', r.message || 'Switching banks failed.');
			toast('ok', `Bank ${b.toUpperCase()} starts next.`);
			const stock = !family.test(banks[b] || '');
			await restart('Restart now?', stock ? 'The box starts the stock firmware. To come back to IDEASWRT, use the stock firmware’s upgrade page or the recovery steps in the IDEASWRT guide.' : `Bank ${b.toUpperCase()} is used from the next start.`);
			redraw();
		};
		return card('system', 'Firmware banks', null, h('div', {},
			h('p', { class: 'text-sm opacity-80 mb-3' }, 'The box has two flash banks. IDEASWRT runs from one; the other usually keeps the stock firmware, so you can always go back.'),
			h('ul', { class: 'space-y-2' }, [ 'a', 'b' ].map(b => h('li', { class: 'flex items-center gap-3 rounded-box border border-base-300 p-3' },
				h('div', { class: 'flex-1 min-w-0' },
					h('div', { class: 'font-medium' }, `Bank ${b.toUpperCase()}`,
						banks.running == b && h('span', { class: 'badge badge-soft badge-success badge-sm ml-2' }, 'running'),
						banks.next == b && banks.running != b && h('span', { class: 'badge badge-soft badge-warning badge-sm ml-2' }, 'starts next')),
					h('div', { class: 'text-sm opacity-70 truncate' }, bankLabel(banks[b]))),
				banks.next != b && banks[b] && banks[b] != 'no bootable image' &&
					h('button', { class: 'btn btn-sm btn-outline', onclick: () => choose(b) }, family.test(banks[b]) ? 'Start next' : 'Switch to stock'))))));
	},

	backup() {
		const download = () => {
			const f = h('form', { method: 'post', action: '/cgi-bin/cgi-backup', class: 'hidden' }, h('input', { type: 'hidden', name: 'sessionid', value: sessionId() }));
			document.body.append(f);
			f.submit();
			f.remove();
		};
		const restore = async () => {
			const file = await pickFile('.tar.gz,.tgz,application/gzip');
			if (!file) return;
			const b = busy('Checking the backup', 'Uploading…');
			let list;
			try {
				await upload(BACKUP, file);
				list = await exec('/bin/tar', [ '-tzf', BACKUP ]);
			}
			catch (e) { b.close(); return toast('bad', e.message); }
			b.close();
			if (list.code != 0) {
				await call('file', 'remove', { path: BACKUP }).catch(() => {});
				return toast('bad', 'That file isn’t a readable backup.');
			}
			const ok = await modal('Restore this backup?', h('div', { class: 'space-y-2 text-sm' },
				h('p', {}, 'The box takes these settings and restarts. If they give it a different address, open that address afterwards.'),
				h('details', {}, h('summary', { class: 'cursor-pointer opacity-70' }, 'Files in the backup'),
					h('pre', { class: 'text-xs max-h-48 overflow-auto' }, list.stdout))),
				[ [ tr('Cancel', 'Batal'), 'btn-ghost', false ], [ 'Restore and restart', 'btn-warning', true ] ]);
			if (!ok) return call('file', 'remove', { path: BACKUP }).catch(() => {});
			/* restores, then restarts; the call doesn't come back */
			flash('restore').then(r => r.code && toast('bad', `Restoring failed: ${r.stderr || r.code}`)).catch(() => {});
			awaitReconnect(busy('Restarting', 'This page comes back by itself when the box is up again.'));
		};
		return card('backup', tr('Backup and restore', 'Sandaran dan pemulihan'), null, h('div', {},
			h('p', { class: 'text-sm opacity-80' }, tr('Save a copy of your settings before updating the firmware.', 'Simpan salinan tetapan sebelum mengemas kini firmware.')),
			h('div', { class: 'card-actions justify-end mt-3' },
				h('button', { class: 'btn btn-ghost btn-sm', onclick: restore }, tr('Restore…', 'Pulihkan…')),
				h('button', { class: 'btn btn-primary btn-sm', onclick: download }, tr('Download backup', 'Muat turun sandaran')))));
	},

	factoryReset() {
		const go = async () => {
			const confirmInput = field(tr('Type RESET to confirm', 'Taip RESET untuk mengesahkan'), { placeholder: 'RESET' });
			const ok = await modal(tr('Factory reset router?', 'Tetapkan semula kilang router?'),
				h('div', { class: 'space-y-3 text-sm' },
					h('div', { role: 'alert', class: 'alert alert-soft alert-error' }, icon('warn'),
						tr('All Wi-Fi names, ISP logins, static IPs, VPN keys and settings will be erased.', 'Semua nama Wi-Fi, akaun ISP, IP statik, kunci VPN dan tetapan akan dipadamkan.')),
					h('p', {}, tr('The router will reboot to factory defaults with an empty admin password so you can run Quick Setup again.',
						'Router akan dimulakan semula ke tetapan asal supaya anda boleh menjalankan Persediaan Pantas sekali lagi.')),
					confirmInput),
				[ [ tr('Cancel', 'Batal'), 'btn-ghost', false ], [ tr('Erase & Reset', 'Padam & Tetap Semula'), 'btn-error', true ] ]);
			if (!ok) return;
			if (confirmInput.input.value.trim() !== 'RESET')
				return toast('warn', tr('Reset cancelled — type RESET in capitals to proceed.', 'Dibatalkan — taip RESET dalam huruf besar.'));
			flash('reset').catch(() => {});
			awaitReconnect(busy(tr('Resetting to factory defaults', 'Menetapkan semula ke tetapan asal'),
				tr('Do not switch off the power. Quick Setup will open once the router restarts.', 'Jangan matikan kuasa. Persediaan Pantas akan dibuka selepas router dimulakan semula.')), 90000);
		};
		return card('warn', tr('Factory reset', 'Tetapan semula kilang'), null, h('div', { class: 'space-y-3' },
			h('p', { class: 'text-sm opacity-80' }, tr('Erase all custom settings and return IDEAS WRT to first-boot defaults. Download a backup first.',
				'Padam semua tetapan tersuai dan kembalikan IDEAS WRT ke tetapan asal. Muat turun sandaran dahulu.')),
			h('div', { class: 'card-actions justify-end' },
				h('button', { type: 'button', class: 'btn btn-outline btn-error btn-sm', onclick: go }, tr('Factory reset…', 'Tetapan semula kilang…')))));
	}
};
