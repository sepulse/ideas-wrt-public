/* Static artwork only. Live labels and link states are rendered as HTML. */
const pictures = {
	ethernet: `
		<g transform="rotate(-25 60 45)">
			<path d="M5 39H40V51H5" fill="var(--wash)"/>
			<path d="M30 35 48 29H65V61H48L30 55Z" fill="var(--wash)"/>
			<path d="M41 32V58M50 30V60M58 30V60" stroke-width="2"/>
			<path d="M65 28H101V62H65Z" fill="var(--face)"/>
			<path d="M65 34H79V56H65M65 41H79M65 49H79" stroke-width="2"/>
			<path d="M86 28V21H76L51 15 71 28" fill="var(--face)"/>
			<path d="M90 35H100M90 40H100M90 45H100M90 50H100M90 55H100" stroke-width="3"/>
		</g>`,
	optic: `
		<g transform="rotate(-25 60 45)">
			<path d="M6 42H34V48H6" fill="var(--wash)"/>
			<path d="M28 39 52 34H62V56H52L28 51Z" fill="var(--face)"/>
			<path d="M37 38V52M44 36V54M51 35V55" stroke-width="2"/>
			<path d="M92 41H109V49H92Z" fill="var(--face)"/>
			<path d="M58 29H98V61H58Z" fill="var(--wash)"/>
			<path d="M58 37H98M58 53H98M65 42V48M70 42V48M75 42V48M86 29V24H96V29"/>
		</g>`,
	globe: `
		<circle cx="60" cy="45" r="35" fill="var(--wash)"/>
		<path d="M36 20Q60 35 84 20M36 70Q60 55 84 70M25 45H95M60 10V80"/>
		<ellipse cx="60" cy="45" rx="17" ry="35"/>
		<g fill="var(--face)" stroke-width="2.8">
			<circle cx="44" cy="25" r="4"/><circle cx="77" cy="45" r="4"/><circle cx="44" cy="65" r="4"/>
		</g>`,
	box: `
		<g fill="var(--face)">
			<path d="M18 53 10 13Q10 10 13 10L15 12 24 53ZM102 53 110 13Q110 10 107 10L105 12 96 53Z"/>
			<path d="M6 63 18 46Q20 43 24 43H96Q100 43 102 46L114 63V74Q114 79 109 79H11Q6 79 6 74Z"/>
		</g>
		<path stroke-width="1.6" opacity=".6" d="M24 50 21 55M29 50 26 55M34 50 31 55M39 50 36 55M81 50 84 55M86 50 89 55M91 50 94 55M96 50 99 55"/>
		<rect x="6" y="61" width="108" height="18" rx="5" fill="var(--wash)"/>
		<path stroke-width="3.6" d="M16 70h1M24 70h1M32 70h1M40 70h1"/>
		<path stroke-width="2.5" d="M91 70h12"/>
		<path stroke-width="3.5" d="M41 19Q60 3 79 19M48 26Q60 16 72 26M55 33Q60 29 65 33"/>
		<circle cx="60" cy="37" r="1.8" fill="currentColor" stroke="none"/>`,
	devices: `
		<rect x="13" y="16" width="81" height="53" rx="5" fill="var(--face)"/>
		<rect x="19" y="22" width="69" height="41" rx="1" fill="var(--wash)" stroke-width="1.6"/>
		<path d="M6 69H101L96 76H12Z" fill="var(--face)"/>
		<path d="M45 69H62" stroke-width="4"/>
		<rect x="77" y="31" width="31" height="50" rx="5" fill="var(--face)"/>
		<path d="M83 38h19v33H83Z" fill="var(--wash)" stroke-width="1.6"/>
		<path d="M90 76h5"/>
		<path d="M36 46l7 7 15-18" stroke-width="3.5"/>`,
	vpn: `
		<path d="M60 9 91 21V43Q91 68 60 82Q29 68 29 43V21Z" fill="var(--wash)"/>
		<rect x="46" y="41" width="28" height="21" rx="4" fill="var(--face)"/>
		<path d="M51 41V34a9 9 0 0 1 18 0v7M60 49v5" stroke-width="3.5"/>`
};

export function networkArt(name) {
	const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	el.setAttribute('viewBox', '0 0 120 90');
	el.setAttribute('class', 'network-art');
	el.setAttribute('aria-hidden', 'true');
	el.innerHTML = pictures[name];
	return el;
}
