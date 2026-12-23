/* Quick Setup: Router Mode vs Access Point (AP) Mode, Internet/DNS, Wi-Fi, Review. */
import { h, icon, field, choice, toast, redraw, busy } from '../lib/ui.js';
import { t, tr } from '../lib/i18n.js';
import { routerMode, maybe, uci, list, DEFAULT_LAN_IP, AP_FALLBACK_IP } from '../lib/rpc.js';
import { save, redirectTo } from '../lib/apply.js';
import { dnsSettings } from '../lib/dns.js';
import { addressFields, buildApOps, connectionEditor, protocol } from '../lib/interfaces.js';
import { bandLabel, editableBand, wifiEditor } from '../lib/smart-connect.js';
import { networkArt } from '../lib/art.js';

const IP4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

export default {
	get title() { return t('nav_setup'); },
	async render(main, { hasWifi, switchMode, signal }) {
		const [ wifi, dump, providers, devs ] = await Promise.all([
			hasWifi && maybe('ideaswrt.wifi', 'status', {}, null),
			maybe('network.interface', 'dump'),
			maybe('ideaswrt', 'presets'),
			maybe('luci-rpc', 'getNetworkDevices'),
			uci.load('network', 'dhcp', 'ideaswrt', 'wireless', 'dnsproxy', 'dnsdirector', 'sqm', 'firewall')
		]);
		if (!main.isConnected) return;

		const lanPorts = Object.keys(devs || {}).filter(n => /^lan\d+$/.test(n)).sort((a, b) => a.slice(3) - b.slice(3));
		const allPorts = lanPorts.length ? lanPorts : [ 'lan1', 'lan2', 'lan3', 'lan4' ];
		const curMode = routerMode(), wasAp = curMode == 'ap', isBridge = curMode == 'bridge';
		const wan = uci.get('network', 'wan') || {}, lan = uci.get('network', 'lan') || {};
		const curLanIp = wasAp ? DEFAULT_LAN_IP : (list(lan.ipaddr)[0] || DEFAULT_LAN_IP).split('/')[0];
		const current = dump.interface?.find(i => i.interface == (wasAp ? 'lan' : 'wan'));
		const canWan = !isBridge && [ 'dhcp', 'pppoe', 'static', undefined ].includes(wan.proto);
		let opMode = wasAp ? 'ap' : 'router';
		const lanIpField = field(tr('Router LAN IP', 'IP LAN Router'), { value: curLanIp, placeholder: DEFAULT_LAN_IP,
			hint: tr('Default 192.168.50.1 avoids HQ (192.168.0.1) & HUB (192.168.1.1) clashes.', 'Lalai 192.168.50.1 mengelakkan konflik HQ (192.168.0.1) & HUB (192.168.1.1).') });
		const editor = canWan && connectionEditor(false, providers.presets || [], () => lanIpField.input.value.trim());
		const dns = canWan && dnsSettings({ compact: true, live: current });
		const apProto = choice(tr('AP management IP', 'IP pengurusan AP'), [
			[ 'dhcp', tr('Auto (DHCP from main router)', 'Automatik (DHCP router utama)') ],
			[ 'static', tr('Static IP (Recommended for HQ/HUB)', 'IP Statik (Disyorkan untuk HQ/HUB)') ]
		], wasAp && lan.proto == 'static' ? 'static' : 'dhcp');
		const apStatic = addressFields(wasAp && lan.proto == 'static' ? lan : { ipaddr: '', netmask: '255.255.255.0', gateway: '', dns: [] },
			{ dnsLabel: 'DNS (IPv4)', dnsOptional: true, ipPlaceholder: '192.168.0.2' });

		const wifiBands = (wifi?.bands || []).filter(editableBand);
		const { shared, note, networks, bands, sharing, activeNetworks, validateNames } = wifiEditor(wifiBands, wifi?.same_name);
		const details = h('div', { class: 'settings-form' });
		const showBands = () => details.replaceChildren(...activeNetworks().map(n => n.el));
		if (shared) shared.input.addEventListener('change', showBands);
		showBands();
		const unavailable = (wifi?.bands || []).filter(b => !wifiBands.includes(b)).map(b =>
			h('p', { class: 'settings-hint' }, bandLabel(b), b.enabled
				? tr(' — edit in Wi-Fi settings.', ' — ubah dalam tetapan Wi-Fi.')
				: tr(' is off.', ' dimatikan.')));

		const first = uci.get('ideaswrt', 'setup', 'done') == '0';
		const panel = h('div', { class: 'quick-panel' }), progress = h('ol', { class: 'setup-progress' });
		const hint = txt => h('p', { class: 'settings-hint' }, txt);
		main.append(h('div', { class: 'quick-title' }, h('h1', {}, this.title),
			h('button', { type: 'button', class: 'manual-link', onclick: () => switchMode(true, 'manual') },
				icon('system', 'size-4'), tr('Advanced / Manual', 'Lanjutan / Manual'))),
			h('section', { class: 'quick-setup' }, progress, panel));

		const stepsOf = () => [ 'mode', ...(opMode == 'router' ? [ 'wan' ] : []), ...(networks.length ? [ 'wifi' ] : []), 'review' ];
		const run = crypto.getRandomValues(new Uint32Array(1))[0];
		let step = 0, saving = false, pendingFocus = null;
		history.replaceState({ run, step }, '');

		const backTo = (target, focus = null) => {
			if (saving || target >= step) return;
			pendingFocus = focus;
			history.go(target - step);
		};
		window.addEventListener('popstate', ({ state }) => {
			if (!main.isConnected || state?.run !== run || state.step === step) return;
			const delta = state.step - step;
			if (saving) return history.go(-delta);
			if (delta > 0) {
				try { plan(state.step); }
				catch (err) { panel.querySelector('[role=alert]').textContent = err.message; return history.go(-delta); }
			}
			step = state.step;
			draw();
			pendingFocus?.focus();
			pendingFocus = null;
		}, { signal });

		const reviewRow = (label, value, target, focus) => h('div', { class: 'manual-review' },
			h('strong', {}, label), h('div', {}, value),
			h('button', { type: 'button', class: 'link link-primary', onclick: () => backTo(target, focus) }, tr('Edit', 'Ubah')));

		function plan(upto = stepsOf().length - 1) {
			const steps = stepsOf(), has = id => steps.indexOf(id) >= 0 && steps.indexOf(id) <= upto;
			const netOps = [], ops = [], review = [];
			let wifiChanged = false, targetIp = null, ipMoves = false;

			if (opMode == 'ap') {
				const proto = apProto.input.value;
				const staticCfg = proto == 'static' ? apStatic.read() : null;
				const curStaticIp = (list(lan.ipaddr)[0] || '').split('/')[0];
				const apIpMoves = !wasAp || proto != lan.proto || (proto == 'static' && staticCfg.ipaddr != curStaticIp);
				const apCfgChanged = apIpMoves || (proto == 'static' && (staticCfg.netmask != (lan.netmask || '') || staticCfg.gateway != (lan.gateway || '') || staticCfg.dns.join(' ') != list(lan.dns).join(' ')));
				if (apCfgChanged || first) netOps.push(...buildApOps({ proto, staticCfg, lanPorts: allPorts }));
				targetIp = proto == 'static' ? staticCfg.ipaddr : AP_FALLBACK_IP;
				ipMoves = apIpMoves;
				review.push(reviewRow(t('mode_prefix'), [ t('mode_ap_short'),
					proto == 'static' ? `${tr('Static IP', 'IP Statik')}: ${staticCfg.ipaddr} (GW ${staticCfg.gateway})`
						: `${protocol('dhcp')} · ${tr('Fallback', 'Kecemasan')}: ${AP_FALLBACK_IP}` ], 0, apProto.input));
			} else {
				if (isBridge) throw Error(tr('Use Advanced / Manual to switch out of Bridge mode, or pick AP Mode.', 'Gunakan Lanjutan / Manual untuk keluar daripada mod Bridge, atau pilih Mod AP.'));
				const addr = lanIpField.input.value.trim(), last8 = +addr.split('.')[3];
				if (!IP4.test(addr) || last8 < 1 || last8 > 254 || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(addr))
					throw Error(tr('Enter a private LAN IP like 192.168.50.1.', 'Masukkan IP LAN peribadi seperti 192.168.50.1.'));
				const lanChanged = wasAp || addr != curLanIp;
				const connection = has('wan') ? (editor ? editor.read() : { ops: [], label: tr('Existing connection', 'Sambungan semasa') }) : null;
				if (wasAp) {
					const wanSetDev = connection?.ops.find(o => o[0] == 'set' && o[1] == 'network' && o[2] == 'wan' && o[3].device)?.[3].device;
					const wanDev = (wanSetDev || wan.device || '').split('.')[0];
					const lanBr = uci.sections('network', 'device').find(s => s.name == 'br-lan');
					if (lanBr && /^lan\d+$/.test(wanDev))
						netOps.push([ 'set', 'network', lanBr['.name'], { ports: allPorts.filter(p => p != wanDev), bridge_empty: '1' } ]);
					for (const w of [ 'wan', 'wan6' ]) if (uci.get('network', w)) {
						netOps.push([ 'set', 'network', w, { auto: '1' } ]);
						netOps.push([ 'unset', 'network', w, 'disabled' ]);
					}
					netOps.push([ 'set', 'network', 'lan', { proto: 'static', ipaddr: addr, netmask: '255.255.255.0', ip6assign: '60' } ]);
					for (const k of [ 'gateway', 'dns' ]) if (lan[k]) netOps.push([ 'unset', 'network', 'lan', k ]);
					if (uci.get('network', 'lan_mgmt')) netOps.push([ 'remove', 'network', 'lan_mgmt' ]);
					netOps.push([ 'set', 'dhcp', 'lan', { ignore: '0', start: '100', limit: '150', leasetime: '12h', ra: 'server', dhcpv6: 'server' } ]);
					netOps.push([ 'set', 'ideaswrt', 'setup', { mode: /^pon/.test(wanSetDev || wan.device || '') ? 'combo' : 'router', done: '1' } ]);
				} else if (addr != curLanIp) {
					netOps.push([ 'set', 'network', 'lan', { ipaddr: addr, netmask: '255.255.255.0' } ]);
				}
				if (lanChanged) { targetIp = addr; ipMoves = true; }
				review.push(reviewRow(t('mode_prefix'), `${t('mode_router_short')} · LAN ${addr}`, 0, lanIpField.input));

				if (has('wan')) {
					netOps.push(...connection.ops);
					review.push(reviewRow('Internet', connection.label, steps.indexOf('wan'), editor?.el?.querySelector('select')));
					if (dns) {
						const resolver = dns.read();
						netOps.push(...resolver.ops);
						review.push(reviewRow('DNS', resolver.label, steps.indexOf('wan'), dns.input));
					}
				}
			}

			if (has('wifi')) {
				validateNames();
				for (const n of activeNetworks()) {
					const ssid = n.name.input.value, key = n.password.input.value;
					const group = sharing() ? wifiBands : [ n.b ];
					let pwChanged = false;
					for (const b of group) {
						const values = {};
						if (ssid != b.ssid) {
							if (!ssid.trim() || new TextEncoder().encode(ssid).length > 32) throw Error(tr('Wi-Fi name must be 1–32 bytes.', 'Nama Wi-Fi mesti 1–32 bait.'));
							values.ssid = ssid;
						}
						if (key != b.key) {
							if (!/^[\x20-\x7e]{8,63}$/.test(key)) throw Error(tr('Use 8–63 printable ASCII characters.', 'Gunakan 8–63 aksara ASCII.'));
							values.key = key;
							pwChanged = true;
						}
						if (Object.keys(values).length) { wifiChanged = true; ops.push([ 'set', 'wireless', b.iface, values ]); }
					}
					review.push(reviewRow('Wi-Fi' + (sharing() ? ` (${bands})` : n.suffix),
						[ ssid, pwChanged && hint(tr('Password changed', 'Kata laluan ditukar')) ], steps.indexOf('wifi'), n.name.input));
				}
			}
			if (first && !netOps.some(o => o[1] == 'ideaswrt')) ops.push([ 'set', 'ideaswrt', 'setup', { done: '1' } ]);
			return { netOps, ops, review, wifiChanged, targetIp, ipMoves, changed: !!(netOps.length || ops.length) };
		}

		const modeCard = (id, art, title, desc) => h('label', { class: 'manual-cable' },
			networkArt(art), h('span', {}, h('strong', {}, title), h('span', {}, desc)),
			h('input', { type: 'radio', name: 'opmode', value: id, checked: opMode == id, class: 'radio radio-primary radio-sm',
				onchange: () => { opMode = id; draw(); } }));

		const syncAp = () => { apStatic.el.hidden = apProto.input.value != 'static'; };
		apProto.input.onchange = syncAp;

		function draw() {
			const steps = stepsOf(), last = steps.length - 1, curId = steps[step] || 'mode';
			const names = { mode: t('mode_prefix'), wan: 'Internet', wifi: 'Wi-Fi', review: tr('Review', 'Semak') };
			progress.replaceChildren(...steps.map((id, i) => h('li', { 'aria-current': i == step ? 'step' : null, class: i < step ? 'completed' : '' },
				i < step ? h('button', { type: 'button', class: 'manual-link', onclick: () => backTo(i) },
					h('span', {}, icon('ok', 'size-4')), names[id]) : [ h('span', {}, i + 1), names[id] ])));

			const summary = curId == 'review' && plan(last);
			const titles = {
				mode: tr('Choose operation mode', 'Pilih mod operasi'),
				wan: tr('Internet connection', 'Sambungan internet'),
				wifi: tr('Set up Wi-Fi', 'Tetapkan Wi-Fi'),
				review: tr('Review your settings', 'Semak tetapan anda')
			};
			const error = h('p', { role: 'alert', class: 'text-error text-sm' });
			const submit = h('button', { class: 'btn btn-primary' },
				curId == 'review' ? (summary.changed ? tr('Save and finish', 'Simpan dan selesai') : tr('Finish', 'Selesai')) : tr('Next', 'Seterusnya'),
				curId != 'review' && icon('chevron', 'size-4'));

			syncAp();
			const body = curId == 'mode' ? [
				h('div', { class: 'manual-cables' },
					modeCard('router', 'globe', t('mode_router_short'), tr('Main router for ISP fibre/Ethernet with DHCP, NAT, SQM & DNS Director.', 'Router utama untuk gentian/Ethernet dengan DHCP, NAT, SQM & DNS Director.')),
					modeCard('ap', 'box', t('mode_ap_short'), tr('Extends HQ/HUB router. Bridges all 4 LAN ports, disables DHCP & silences LOS LED.', 'Sambung ke router HQ/HUB. Gabung semua 4 port LAN, matikan DHCP & senyapkan LED LOS.'))),
				opMode == 'router' ? [
					isBridge && h('div', { role: 'status', class: 'alert alert-soft alert-info text-sm' }, icon('info', 'size-5 shrink-0'),
						tr('Currently in Bridge mode. Use Advanced / Manual to switch to Router mode, or choose AP Mode here.', 'Sedang dalam mod Bridge. Gunakan Lanjutan / Manual untuk mod Router, atau pilih Mod AP.')),
					!isBridge && lanIpField
				] : [
					apProto, apStatic.el,
					hint(tr(`All 4 LAN ports work as uplink/LAN. Fallback recovery IP: ${AP_FALLBACK_IP}.`, `Semua 4 port LAN berfungsi sebagai uplink/LAN. IP kecemasan: ${AP_FALLBACK_IP}.`))
				]
			] : curId == 'wan' ? [
				h('div', { class: 'setup-current' }, networkArt('globe'),
					h('div', {}, h('strong', {}, tr('Current connection', 'Sambungan semasa')),
						hint(current?.up ? t('st_connected') : tr('Check cable or ISP settings.', 'Semak kabel atau tetapan ISP.')))),
				editor ? editor.el : hint(tr('Use Manual to change WAN port or GPON mode.', 'Gunakan Manual untuk menukar port WAN atau mod GPON.')),
				dns && dns.el
			] : curId == 'wifi' ? [ shared, note, details, unavailable ] : [
				h('div', {}, summary.review),
				summary.ipMoves && h('div', { role: 'status', class: 'alert alert-soft alert-info text-sm' }, icon('info', 'size-5 shrink-0'),
					opMode == 'ap' && apProto.input.value == 'dhcp'
						? tr(`Connect any LAN port to your main router. Open the DHCP IP assigned by your main router (or fallback http://${AP_FALLBACK_IP}/).`,
							`Sambung mana-mana port LAN ke router utama. Buka IP DHCP daripada router utama (atau IP kecemasan http://${AP_FALLBACK_IP}/).`)
						: tr(`After applying, open http://${summary.targetIp}/ to manage this device.`, `Selepas disimpan, buka http://${summary.targetIp}/ untuk mengurus peranti ini.`)),
				summary.wifiChanged && hint(tr('Reconnect devices to the new Wi-Fi after saving.', 'Sambungkan semula peranti ke Wi-Fi baharu selepas menyimpan.'))
			];

			const form = h('form', {},
				h('h2', { tabindex: '-1' }, titles[curId]), body, error,
				h('div', { class: 'form-actions' },
					step ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => backTo(step - 1) }, tr('Back', 'Kembali'))
						: h('a', { href: '#/home', class: 'btn btn-ghost' }, tr('Exit', 'Keluar')), submit));
			form.oninput = () => { error.textContent = ''; };
			form.onsubmit = async e => {
				e.preventDefault();
				if (submit.disabled) return;
				try {
					const planned = plan(step);
					if (step < last) {
						history.pushState({ run, step: step + 1 }, '');
						step++;
						draw();
						return;
					}
					saving = true;
					main.inert = true;
					if (planned.ipMoves) {
						const combined = [ ...planned.netOps, ...planned.ops ];
						await save(combined, { rollback: false, what: tr('Applying network mode', 'Menggunakan mod rangkaian') });
						delete main.dataset.edited;
						if (opMode == 'ap' && apProto.input.value == 'dhcp') {
							busy(tr('Switched to AP Mode', 'Ditukar ke Mod AP'),
								tr(`Connect any LAN port to your main router, then open its assigned DHCP IP or fallback http://${AP_FALLBACK_IP}/.`,
									`Sambung mana-mana port LAN ke router utama, kemudian buka IP DHCP router utama atau http://${AP_FALLBACK_IP}/.`));
							return;
						}
						return redirectTo(planned.targetIp, '#/home', 7000);
					}
					if (planned.netOps.length && !await save(planned.netOps, { what: tr('Saving network', 'Menyimpan rangkaian') }))
						throw Error(tr('Network changes reverted.', 'Tetapan rangkaian dipulihkan.'));
					if (planned.ops.length && !await save(planned.ops, { rollback: !planned.wifiChanged, what: tr('Saving Wi-Fi', 'Menyimpan Wi-Fi') }))
						throw Error(tr('Wi-Fi settings reverted.', 'Tetapan Wi-Fi dipulihkan.'));
					delete main.dataset.edited;
					toast('ok', tr('Setup complete.', 'Persediaan selesai.'));
					location.hash = '#/home';
				} catch (err) {
					saving = false;
					main.inert = false;
					error.textContent = err.message;
				}
			};
			panel.replaceChildren(form);
			if (step || document.activeElement === document.body) form.querySelector('h2').focus({ preventScroll: true });
		}
		draw();
	}
};
