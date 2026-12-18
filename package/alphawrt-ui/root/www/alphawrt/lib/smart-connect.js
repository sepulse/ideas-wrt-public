import { h, field, toggle } from './ui.js';
import { tr } from './i18n.js';

export const editableBand = b => b.enabled && /^(psk2|psk-mixed|sae|sae-mixed)(\+|$)/.test(b.encryption);
export const bandLabel = b => ({ '2g': '2.4 GHz', '5g': '5 GHz', '6g': '6 GHz' })[b.band] || b.band;
function networkFields(b, suffix) {
	const name = field(tr('Wi-Fi name', 'Nama Wi-Fi') + suffix, { value: b.ssid, maxlength: 32 });
	const password = field(tr('Wi-Fi password', 'Kata laluan Wi-Fi') + suffix, { value: b.key, password: true, autocomplete: 'new-password',
		hint: tr('Use 8–63 characters.', 'Gunakan 8–63 aksara.') });
	return { b, name, password, suffix, el: h('div', {}, name, password) };
}

// Quick Setup and both dashboard views share the same drafts and naming rules.
export function wifiEditor(wifiBands, sameName, fields = networkFields) {
	const networks = wifiBands.map(b => fields(b, ' (' + bandLabel(b) + ')'));
	const bands = wifiBands.map(bandLabel).join(' + ');
	const shared = networks.length > 1 && toggle('Smart Connect', sameName);
	if (shared) shared.input.setAttribute('aria-describedby', 'smart-connect-note');
	const sharing = () => shared && shared.input.checked;
	const combined = shared && fields(wifiBands[0], '');
	const activeNetworks = () => sharing() ? [ combined ] : networks;
	const note = shared && h('p', { id: 'smart-connect-note', class: 'settings-hint' });
	function updateNote() {
		const one = sharing();
		note.textContent = one
			? tr(`${bands} share one Wi-Fi name and password. Your devices choose the band automatically.`,
				`${bands} berkongsi satu nama dan kata laluan Wi-Fi. Peranti anda memilih jalur secara automatik.`)
			: tr(`Use a different Wi-Fi name for each band. Turn on Smart Connect to use the same details for ${bands}.`,
				`Gunakan nama Wi-Fi berbeza bagi setiap jalur. Hidupkan Smart Connect untuk menggunakan nama dan kata laluan yang sama bagi ${bands}.`);
	}
	if (shared) {
		// Keep the shared draft independent from custom names and passwords.
		let splitEdited = false;
		function suggestNames() {
			const base = combined.name.input.value.trim().replace(/[-_ ](?:2\.4|5|6)g(?:hz)?$/i, '');
			const encoder = new TextEncoder();
			for (const n of networks) {
				const ending = '-' + bandLabel(n.b).replace(' GHz', 'G');
				let prefix = '';
				for (const char of base) {
					if (encoder.encode(prefix + char + ending).length > 32) break;
					prefix += char;
				}
				n.name.input.value = prefix ? prefix.trimEnd() + ending : '';
			}
		}
		if (!sharing()) {
			splitEdited = new Set(networks.map(n => n.name.input.value.trim())).size === networks.length;
			if (!splitEdited) suggestNames();
		}
		for (const n of networks) for (const control of [ n.name, n.password ])
			control.input.addEventListener('input', () => { splitEdited = true; });
		shared.input.onchange = () => {
			if (!sharing() && !splitEdited) {
				suggestNames();
				if (sameName) for (const n of networks) n.password.input.value = combined.password.input.value;
			}
			updateNote();
		};
	}
	if (shared) updateNote();
	function validateNames() {
		const names = new Set();
		for (const n of activeNetworks()) {
			const ssid = n.name.input.value.trim();
			if (names.has(ssid)) {
				n.name.input.focus();
				throw Error(tr('Use a different Wi-Fi name for each band or turn on Smart Connect.',
					'Gunakan nama Wi-Fi berbeza bagi setiap jalur atau hidupkan Smart Connect.'));
			}
			names.add(ssid);
		}
	}
	return { shared, note, networks, bands, sharing, activeNetworks, validateNames };
}
