import { h, icon, badge, alert, card, rows, field, choice, modal, toast, redraw, copyText } from '../lib/ui.js';
import { t, tr } from '../lib/i18n.js';
import { call, maybe, uci, list, routerMode, DEFAULT_LAN_IP } from '../lib/rpc.js';
import { save } from '../lib/apply.js';
import { qrSvg } from '../lib/qr.js';
import { fmtBytes } from '../lib/stats.js';

function fmtAgo(ts) {
	if (!ts || ts <= 0) return 'Never';
	const s = Math.floor(Date.now() / 1000) - ts;
	if (s < 60) return 'Just now';
	if (s < 3600) return `${Math.floor(s / 60)} min ago`;
	if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
	return `${Math.floor(s / 86400)} d ago`;
}

function makeClientConf({ clientPriv, clientIp, serverPub, endpoint, psk, dns, allowedIps = '0.0.0.0/0, ::/0' }) {
	let conf = `[Interface]
PrivateKey = ${clientPriv}
Address = ${clientIp}/32
DNS = ${dns || '10.8.0.1'}

[Peer]
PublicKey = ${serverPub}
Endpoint = ${endpoint}
AllowedIPs = ${allowedIps}
PersistentKeepalive = 25
`;
	if (psk) {
		conf = conf.replace('[Peer]\n', `[Peer]\nPresharedKey = ${psk}\n`);
	}
	return conf;
}

function lanSubnet() {
	const raw = list(uci.get('network', 'lan', 'ipaddr'))[0] || DEFAULT_LAN_IP;
	const ip = raw.split('/')[0].split('.');
	return ip.length == 4 ? `${ip[0]}.${ip[1]}.${ip[2]}.0/24` : '192.168.50.0/24';
}

export default {
	get title() { return t('vpn_server'); },

	async render(main) {
		await uci.load('network', 'firewall', 'ideaswrt');

		const wgInstalled = await maybe('luci.wireguard', 'getWgInstances', {}, null).then(r => r !== null).catch(() => false);
		const content = h('div', { class: 'grid gap-4 lg:grid-cols-2 items-start' });
		main.append(h('h1', { class: 'text-2xl font-bold' }, this.title),
			h('p', { class: 'text-sm opacity-70' }, tr('Remote access into your home network via WireGuard.', 'Akses jarak jauh ke rangkaian rumah anda melalui WireGuard.')),
			content);

		if (!wgInstalled) {
			content.append(card('vpn', 'WireGuard', badge('warn', 'Not installed'), h('div', { class: 'space-y-3' },
				h('p', { class: 'text-sm opacity-80' }, 'WireGuard isn’t in this build, so this box can’t be a VPN server.'),
				h('div', { class: 'card-actions justify-end' },
					h('a', { href: '/cgi-bin/luci/', class: 'btn btn-ghost btn-sm text-primary' }, 'Advanced settings', icon('external', 'size-4'))))));
			return;
		}

		const tick = async () => {
			await uci.load('network', 'firewall', 'ideaswrt');
			const [ instances, ifDump, ts ] = await Promise.all([
				maybe('luci.wireguard', 'getWgInstances'),
				maybe('network.interface', 'dump'),
				maybe('tailscale', 'get_status', {}, null)
			]);

			const wg = uci.get('network', 'wg0');
			const mode = routerMode(), needForward = mode == 'bridge' || mode == 'ap';
			const localIp = mode == 'bridge' ? '192.168.100.1' : (ifDump?.interface?.find(i => i.interface == 'lan')?.['ipv4-address']?.[0]?.address || location.hostname);

			const wanIp = ifDump?.interface?.find(i => i.interface == 'wan')?.['ipv4-address']?.[0]?.address;
			let epHost = location.hostname;
			if (wanIp && !/^192\.168\./.test(wanIp) && !/^10\./.test(wanIp) && !/^172\.(1[6-9]|2\d|3[01])\./.test(wanIp)) {
				epHost = wanIp;
			}
			const listenPort = wg?.listen_port || '51820';
			const endpoint = `${epHost}:${listenPort}`;

			let serverPub = instances?.wg0?.public_key;
			if (!serverPub && wg?.private_key) {
				const keys = await maybe('luci.wireguard', 'getPublicAndPrivateKeyFromPrivate', { privkey: wg.private_key });
				serverPub = keys?.keys?.pub || '';
			}

			content.replaceChildren(...[
				needForward && h('div', { class: 'lg:col-span-2' }, alert('off', mode == 'ap' ? tr('AP mode: forward a port on your main router', 'Mod AP: majukan port pada router utama') : tr('Bridge mode: forward a port on your router', 'Mod Bridge: majukan port pada router'),
					tr(`To reach this VPN from outside, forward ${listenPort} UDP on your main router to ${localIp}.`, `Untuk akses VPN dari luar, majukan ${listenPort} UDP pada router utama ke ${localIp}.`))),
				...(wg ? [ this.serverCard(wg, serverPub, endpoint, instances?.wg0?.peers || []), this.peersCard(serverPub, endpoint, instances?.wg0?.peers || []) ] : [ this.setupCard() ]),
				ts?.status && ts.status != 'not_installed' && this.tailscaleCard(ts)
			].filter(Boolean));
		};

		await tick();
		return tick;
	},

	setupCard() {
		const btn = h('button', { type: 'button', class: 'btn btn-primary btn-sm', onclick: () => this.enableServer(btn) }, 'Set up WireGuard');
		return card('vpn', 'WireGuard', badge('off', 'Off'), h('div', { class: 'space-y-3' },
			h('p', { class: 'text-sm opacity-80' }, 'A private, fast, encrypted tunnel back home: browse safely on public Wi-Fi, reach your NAS and servers, and send your phone’s traffic through your home fibre.'),
			h('div', { class: 'card-actions justify-end' }, btn)));
	},

	serverCard(wg, serverPub, endpoint, livePeers = []) {
		const copy = () => copyText(serverPub).then(() => toast('ok', t('btn_copied')), () => toast('warn', tr('Select and copy the key.', 'Pilih dan salin kunci.')));
		const now = Date.now() / 1000;
		const active = livePeers.filter(p => +p.latest_handshake > 0 && now - +p.latest_handshake < 180).length;
		const totRx = livePeers.reduce((s, p) => s + (+p.transfer_rx || 0), 0);
		const totTx = livePeers.reduce((s, p) => s + (+p.transfer_tx || 0), 0);
		const fwds = uci.sections('firewall', 'forwarding');
		const toWan = fwds.some(f => f.src == 'vpn' && f.dest == 'wan');
		const toLan = fwds.some(f => f.src == 'vpn' && f.dest == 'lan');
		const policy = [ toWan && 'WAN (Internet NAT)', toLan && `LAN (${lanSubnet()})` ].filter(Boolean).join(' + ') || 'Isolated';
		return card('vpn', t('vpn_server'), badge('ok', `${active}/${livePeers.length} ${tr('active', 'aktif')}`), h('div', { class: 'space-y-4' },
			h('div', { class: 'grid grid-cols-2 gap-3' },
				h('div', { class: 'stat-pill' }, h('span', { class: 'text-xs opacity-70' }, tr('VPN RX Total', 'Jumlah RX VPN')), h('strong', { class: 'text-sm font-bold text-primary tabular-nums' }, fmtBytes(totRx))),
				h('div', { class: 'stat-pill' }, h('span', { class: 'text-xs opacity-70' }, tr('VPN TX Total', 'Jumlah TX VPN')), h('strong', { class: 'text-sm font-bold text-warning tabular-nums' }, fmtBytes(totTx)))),
			rows([
				[ tr('Tunnel network', 'Rangkaian terowong'), list(wg.addresses)[0] || '10.8.0.1/24' ],
				[ tr('Listen port', 'Port pendengar'), `${wg.listen_port || '51820'} UDP` ],
				[ tr('Endpoint', 'Titik hujung'), endpoint ],
				[ tr('Routing policy', 'Polisi penghalaan'), policy ],
				serverPub && [ tr('Public key', 'Kunci awam'), h('span', { class: 'inline-flex items-center gap-1 max-w-full' },
					h('span', { class: 'font-mono text-xs truncate', title: serverPub }, serverPub),
					h('button', { type: 'button', class: 'btn btn-ghost btn-xs btn-square -mr-1', 'aria-label': 'Copy public key', onclick: copy }, icon('copy', 'size-3.5'))) ]
			])));
	},

	peersCard(serverPub, endpoint, livePeers) {
		const peers = uci.sections('network', 'wireguard_wg0');
		const live = Object.fromEntries(livePeers.filter(p => p.public_key).map(p => [ p.public_key, p ]));
		const add = h('button', { type: 'button', class: 'btn btn-primary btn-sm', onclick: () => this.addPeer(serverPub, endpoint) }, icon('plus', 'size-4'), 'Add device');
		return card('devices', 'Devices', null, h('div', { class: 'space-y-3' },
			!peers.length ? h('p', { class: 'text-sm opacity-70' }, 'None yet. Add one to get a QR code for your phone or laptop.')
				: h('ul', { class: 'divide-y divide-base-300' }, peers.map(p => {
					const lp = live[p.public_key] || {}, hs = +lp.latest_handshake || 0;
					const active = hs > 0 && Date.now() / 1000 - hs < 180;
					const rx = +lp.transfer_rx || 0, tx = +lp.transfer_tx || 0;
					const ip = (list(p.allowed_ips)[0] || '').replace(/\/32$/, '');
					return h('li', { class: 'flex items-center gap-3 py-2' },
						h('span', { class: 'flex-1 min-w-0' },
							h('span', { class: 'flex items-center gap-2 flex-wrap' }, h('span', { class: 'font-medium truncate' }, p.description || 'Device'),
								h('span', { class: 'badge badge-soft badge-neutral badge-xs' }, p.route_mode == 'split' ? tr('Split LAN', 'LAN Sahaja') : tr('Full Tunnel', 'Terowong Penuh')),
								active ? badge('ok', 'Active') : badge('off', fmtAgo(hs))),
							h('span', { class: 'block text-sm opacity-70 truncate tabular-nums' }, ip, (rx || tx) ? ` · ↓ ${fmtBytes(rx)} · ↑ ${fmtBytes(tx)}` : '')),
						h('button', { type: 'button', class: 'btn btn-ghost btn-sm btn-square text-primary', 'aria-label': tr('Peer details', 'Butiran peranti'), title: tr('Peer details', 'Butiran peranti'),
							onclick: () => this.showPeerInfo(p) }, icon('key', 'size-4')),
						h('button', { type: 'button', class: 'btn btn-ghost btn-sm btn-square text-error', 'aria-label': 'Remove device', title: 'Remove device',
							onclick: () => this.removePeer(p['.name'], p.description || 'Device') }, icon('trash', 'size-4')));
				})),
			h('div', { class: 'card-actions justify-end' }, add)));
	},

	async enableServer(btn) {
		if (btn?.disabled) return;
		if (btn) btn.disabled = true;
		try {
			const keyGen = await maybe('luci.wireguard', 'generateKeyPair');
			if (!keyGen?.keys?.priv)
				return toast('bad', 'Could not generate WireGuard keypair on this box.');

			const priv = keyGen.keys.priv;
			const wgValues = {
				proto: 'wireguard',
				private_key: priv,
				listen_port: '51820',
				addresses: [ '10.8.0.1/24' ]
			};
			const ops = [
				uci.get('network', 'wg0')
					? [ 'set', 'network', 'wg0', wgValues ]
					: [ 'add', 'network', 'interface', wgValues, 'wg0' ]
			];

			const zones = uci.sections('firewall', 'zone');
			const vpnZone = zones.find(z => z.name == 'vpn');
			if (!vpnZone) {
				ops.push([ 'add', 'firewall', 'zone', {
					name: 'vpn',
					network: [ 'wg0' ],
					input: 'ACCEPT',
					output: 'ACCEPT',
					forward: 'ACCEPT',
					masq: '1'
				} ]);
			} else {
				const nets = list(vpnZone.network);
				if (!nets.includes('wg0')) {
					ops.push([ 'set', 'firewall', vpnZone['.name'], { network: [ ...nets, 'wg0' ] } ]);
				}
			}

			const fwds = uci.sections('firewall', 'forwarding');
			if (!fwds.some(f => f.src == 'vpn' && f.dest == 'wan')) {
				ops.push([ 'add', 'firewall', 'forwarding', { src: 'vpn', dest: 'wan' } ]);
			}
			if (!fwds.some(f => f.src == 'vpn' && f.dest == 'lan')) {
				ops.push([ 'add', 'firewall', 'forwarding', { src: 'vpn', dest: 'lan' } ]);
			}

			const rules = uci.sections('firewall', 'rule');
			if (!rules.some(r => r.name == 'Allow-WireGuard')) {
				ops.push([ 'add', 'firewall', 'rule', {
					name: 'Allow-WireGuard',
					src: 'wan',
					proto: 'udp',
					dest_port: '51820',
					target: 'ACCEPT'
				} ]);
			}

			const ok = await save(ops, { what: 'Setting up WireGuard VPN' }).catch(e => { toast('bad', e.message); return null; });
			if (ok === false) return toast('warn', 'The box didn’t confirm the change, so it was undone.');
			if (ok) {
				toast('ok', 'WireGuard VPN server enabled.');
				redraw();
			}
		} finally { if (btn) btn.disabled = false; }
	},

	async addPeer(serverPub, endpoint) {
		const nameField = field('Device name', {
			placeholder: 'e.g. iPhone, work laptop',
			hint: 'Give this device a recognisable name.'
		});
		const routeSel = choice(tr('Client routing policy', 'Polisi penghalaan klien'), [
			[ 'full', tr('Full Tunnel — All Internet + Home LAN (0.0.0.0/0)', 'Terowong Penuh — Semua Internet + LAN Rumah') ],
			[ 'split', tr(`Split Tunnel — Home LAN & DNS Only (${lanSubnet()})`, `Terowong Terpisah — LAN Rumah Sahaja (${lanSubnet()})`) ]
		], 'full');
		const ok = await modal('Add a VPN device', h('div', { class: 'space-y-3' },
			h('p', { class: 'text-sm opacity-80' }, 'Generate a configuration for your phone or laptop to connect to this box.'),
			nameField, routeSel
		), [
			[ 'Cancel', 'btn-ghost', false ],
			[ 'Create', 'btn-primary', true ]
		]);
		if (!ok) return;

		const desc = (nameField.input.value || '').trim() || 'Device';
		const routeMode = routeSel.input.value;
		let clientKeys, pskRes;
		try {
			[ clientKeys, pskRes ] = await Promise.all([
				call('luci.wireguard', 'generateKeyPair'),
				call('luci.wireguard', 'generatePsk').catch(() => null)
			]);
		} catch (e) { return toast('bad', e.message || 'Could not generate client keypair.'); }

		if (!clientKeys?.keys?.pub)
			return toast('bad', 'Could not generate client keypair.');

		const clientPriv = clientKeys.keys.priv;
		const clientPub = clientKeys.keys.pub;
		const psk = pskRes?.psk || '';

		const peers = uci.sections('network', 'wireguard_wg0');
		let nextOctet = 2;
		for (const p of peers) {
			for (const a of list(p.allowed_ips)) {
				const m = /^10\.8\.0\.(\d+)/.exec(a);
				if (m && +m[1] >= nextOctet) nextOctet = +m[1] + 1;
			}
		}
		if (nextOctet > 254) return toast('warn', tr('Maximum peers reached.', 'Had maksimum peranti dicapai.'));
		const clientIp = `10.8.0.${nextOctet}`;

		const peerValues = {
			description: desc,
			public_key: clientPub,
			allowed_ips: [ `${clientIp}/32` ],
			route_allowed_ips: '1',
			route_mode: routeMode
		};
		if (psk) peerValues.preshared_key = psk;

		const ops = [ [ 'add', 'network', 'wireguard_wg0', peerValues ] ];
		const saved = await save(ops, { what: 'Adding device' }).catch(e => { toast('bad', e.message); return null; });
		if (!saved) return saved === false && toast('warn', 'The box didn’t confirm the change, so it was undone.');

		const clientConf = makeClientConf({
			clientPriv,
			clientIp,
			serverPub,
			endpoint,
			psk,
			dns: '10.8.0.1',
			allowedIps: routeMode == 'split' ? `${lanSubnet()}, 10.8.0.0/24` : '0.0.0.0/0, ::/0'
		});

		this.showPeerModal(desc, clientConf);
		redraw();
	},

	showPeerInfo(peer) {
		const ip = (list(peer.allowed_ips)[0] || '10.8.0.2/32').replace(/\/32$/, '');
		modal(peer.description || tr('Device', 'Peranti'), h('div', { class: 'space-y-3 text-sm' },
			rows([
				[ tr('Tunnel IP', 'IP Terowong'), ip ],
				[ tr('Routing policy', 'Polisi penghalaan'), peer.route_mode == 'split' ? tr('Split Tunnel', 'Terowong Terpisah') : tr('Full Tunnel', 'Terowong Penuh') ],
				[ tr('Public key', 'Kunci awam'), h('span', { class: 'font-mono text-xs break-all' }, peer.public_key || '—') ]
			]),
			h('p', { class: 'opacity-75 text-xs border-t border-base-300 pt-2' },
				tr('Peer private keys are never stored on the router. Remove and re-add to issue a new QR/.conf.',
					'Kunci peribadi tidak disimpan pada router. Buang dan tambah semula untuk QR/.conf baharu.'))
		), [ [ tr('Close', 'Tutup'), 'btn-ghost', true ] ]);
	},

	showPeerModal(title, conf) {
		let qrNode;
		try {
			qrNode = qrSvg(conf, 'w-60 h-60 mx-auto rounded-xl p-2 bg-white border border-base-300 shadow-sm');
		} catch (e) {
			console.warn('QR render error:', e);
			qrNode = h('p', { class: 'text-error text-xs' }, 'Configuration too large for QR: copy text below instead.');
		}

		const copyBtn = h('button', {
			type: 'button',
			class: 'btn btn-outline btn-sm gap-2',
			onclick: () => copyText(conf).then(() => toast('ok', t('btn_copied')), () => toast('warn', tr('Select and copy text below.', 'Pilih dan salin teks di bawah.')))
		}, icon('copy', 'size-4'), 'Copy text');

		const dlBtn = h('button', {
			type: 'button',
			class: 'btn btn-outline btn-sm gap-2',
			onclick: () => {
				const blob = new Blob([ conf ], { type: 'text/plain' });
				const a = document.createElement('a');
				const url = URL.createObjectURL(blob);
				a.href = url;
				a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.conf`;
				a.click();
				setTimeout(() => URL.revokeObjectURL(url), 1000);
			}
		}, icon('cable', 'size-4'), 'Download .conf');

		modal(title, h('div', { class: 'space-y-4 text-center' },
			h('div', { role: 'status', class: 'alert alert-soft alert-warning text-xs text-left' }, icon('warn', 'size-4 shrink-0'),
				tr('Shown once — private key is not stored on the router. Save QR or .conf now.',
					'Dipaparkan sekali — kunci peribadi tidak disimpan. Simpan QR atau .conf sekarang.')),
			qrNode,
			h('p', { class: 'text-xs opacity-75' }, 'Open WireGuard on your phone, tap ', h('b', {}, '+'), ' and choose ', h('b', {}, 'Create from QR code'), '.'),
			h('div', { class: 'flex justify-center gap-2' }, copyBtn, dlBtn),
			h('details', { class: 'bg-base-200 border border-base-300 rounded-box p-3 text-left' },
				h('summary', { class: 'text-xs font-semibold cursor-pointer' }, 'View configuration text'),
				h('pre', { class: 'text-xs font-mono p-3 mt-2 rounded bg-base-300 overflow-x-auto select-all whitespace-pre' }, conf)
			)
		), [
			[ 'Done', 'btn-primary', true ]
		]);
	},

	tailscaleCard(ts) {
		const peers = Object.values(ts.peers || {}), online = peers.filter(p => p.online).length;
		const running = ts.status == 'running';
		const login = async ev => {
			ev.target.disabled = true;
			toast('ok', 'Asking Tailscale for a sign-in link…');
			const r = await call('tailscale', 'do_login', { form_data: { loginserver: '' } }).catch(e => ({ error: e.message }));
			ev.target.disabled = false;
			if (!r.url) return toast('bad', r.error || 'Tailscale gave no sign-in link.');
			window.open(r.url, '_blank', 'noopener');
		};
		const logout = async () => {
			if (!await modal('Log out of Tailscale?', h('p', { class: 'text-sm' }, 'Your other Tailscale devices can’t reach this box until you log in again.'),
				[ [ 'Cancel', 'btn-ghost', false ], [ 'Log out', 'btn-warning', true ] ])) return;
			const r = await call('tailscale', 'do_logout').catch(e => ({ error: e.message }));
			toast(r.error ? 'bad' : 'ok', r.error || 'Logged out of Tailscale.');
			redraw();
		};
		const b = running ? badge('ok', 'Connected') : ts.status == 'logout' ? badge('warn', 'Not logged in') : badge('off', 'Stopped');
		return card('vpn', 'Tailscale', b, h('div', { class: 'space-y-3' },
			h('p', { class: 'text-sm opacity-80' }, running
				? `This box is ${ts.ipv4} on ${ts.domain_name || 'your tailnet'}. ${online} of ${peers.length} other devices online.`
				: 'Reach your home network from any device with Tailscale, without opening a port. Works behind CGNAT too.'),
			ts.health && h('p', { class: 'text-xs opacity-60' }, ts.health),
			h('div', { class: 'card-actions justify-end' },
				h('a', { href: '/cgi-bin/luci/admin/vpn/tailscale', class: 'btn btn-ghost btn-sm text-primary' }, 'More settings', icon('external', 'size-4')),
				running ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: logout }, 'Log out')
					: ts.status == 'logout' && h('button', { type: 'button', class: 'btn btn-primary btn-sm', onclick: login }, 'Log in to Tailscale'))));
	},

	async removePeer(sectionName, desc) {
		const ok = await modal(`Remove ${desc}?`, h('p', { class: 'text-sm' }, `This device will no longer be able to connect through this VPN.`), [
			[ 'Cancel', 'btn-ghost', false ],
			[ 'Remove', 'btn-error', true ]
		]);
		if (!ok) return;

		const ops = [ [ 'remove', 'network', sectionName ] ];
		const saved = await save(ops, { what: 'Removing device' }).catch(e => { toast('bad', e.message); return null; });
		if (saved === false) return toast('warn', 'The box didn’t confirm the change, so it was undone.');
		if (saved) {
			toast('ok', `${desc} removed.`);
			redraw();
		}
	}
};
