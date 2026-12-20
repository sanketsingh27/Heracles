import type { CityOption, IndiaPlaceMention, JobListing } from '../shared/job-listings';

// ponytail: This catalog covers common job markets, not every locality. Extend it from missed listings.
const placesByRegion: Record<string, string> = {
  'Andaman and Nicobar Islands|Andaman & Nicobar Islands': 'Sri Vijaya Puram|Port Blair',
  'Andhra Pradesh': 'Visakhapatnam|Vizag; Vijayawada; Guntur; Tirupati; Nellore; Kakinada; Rajahmundry|Rajamahendravaram; Kurnool; Amaravati',
  'Arunachal Pradesh': 'Itanagar',
  Assam: 'Guwahati|Gauhati; Dibrugarh; Silchar; Tezpur; Dispur; Jorhat',
  Bihar: 'Patna; Muzaffarpur; Bhagalpur; Darbhanga',
  Chandigarh: '',
  Chhattisgarh: 'Raipur; Bhilai; Bilaspur; Korba; Durg',
  'Dadra and Nagar Haveli and Daman and Diu|Dadra & Nagar Haveli and Daman & Diu': 'Silvassa',
  'Delhi|New Delhi': '',
  'Delhi NCR|New Delhi NCR|National Capital Region': '',
  Goa: 'Panaji|Panjim; Margao|Madgaon; Vasco da Gama',
  Gujarat: 'Ahmedabad; Gandhinagar; GIFT City|Gujarat International Finance Tec-City; Surat; Vadodara|Baroda; Rajkot; Jamnagar; Anand; Vapi; Bhavnagar',
  Haryana: 'Gurugram|Gurgaon; Faridabad; Panchkula; Panipat; Ambala; Sonipat|Sonepat; Karnal; Hisar; Rohtak; Manesar',
  'Himachal Pradesh': 'Shimla|Simla; Solan; Dharamshala|Dharamsala; Baddi; Mandi',
  'Jammu and Kashmir|Jammu & Kashmir': 'Srinagar; Jammu; Anantnag',
  Jharkhand: 'Ranchi; Jamshedpur; Dhanbad; Bokaro|Bokaro Steel City; Deoghar',
  Karnataka: 'Bengaluru|Bangalore; Mysuru|Mysore; Mangaluru|Mangalore; Hubballi|Hubli; Dharwad; Belagavi|Belgaum; Udupi; Shivamogga|Shimoga; Tumakuru|Tumkur; Kalaburagi|Gulbarga; Electronic City; Whitefield',
  Kerala: 'Kochi|Cochin|Ernakulam; Thiruvananthapuram|Trivandrum; Kozhikode|Calicut; Thrissur|Trichur; Kollam|Quilon; Kannur|Cannanore; Alappuzha|Alleppey; Kottayam; Palakkad|Palghat; Malappuram; Kasaragod',
  Ladakh: 'Leh; Kargil',
  Lakshadweep: 'Kavaratti',
  'Madhya Pradesh': 'Indore; Bhopal; Jabalpur; Gwalior; Ujjain; Sagar; Satna; Dewas',
  Maharashtra: 'Mumbai|Bombay; Navi Mumbai|New Bombay; Pune|Poona; Nagpur; Nashik|Nasik; Thane; Chhatrapati Sambhajinagar|Aurangabad; Kolhapur; Solapur; Amravati; Pimpri-Chinchwad|Pimpri Chinchwad; Latur; Airoli; Hinjawadi|Hinjewadi',
  Manipur: 'Imphal',
  Meghalaya: 'Shillong; Tura',
  Mizoram: 'Aizawl',
  Nagaland: 'Kohima; Dimapur',
  Odisha: 'Bhubaneswar|Bhubaneshwar; Cuttack; Rourkela; Sambalpur; Berhampur|Brahmapur; Puri',
  'Puducherry|Pondicherry': '',
  Punjab: 'Ludhiana; Amritsar; Jalandhar; Mohali|Sahibzada Ajit Singh Nagar|SAS Nagar; Patiala; Bathinda|Bhatinda; Pathankot; Phagwara; Zirakpur',
  Rajasthan: 'Jaipur; Jodhpur; Udaipur; Kota; Ajmer; Bikaner; Alwar; Bhilwara',
  Sikkim: 'Gangtok',
  'Tamil Nadu': 'Chennai|Madras; Coimbatore; Madurai; Tiruchirappalli|Trichy|Tiruchi; Salem; Tiruppur|Tirupur; Erode; Vellore; Hosur; Tirunelveli; Thoothukudi|Tuticorin; Kanchipuram|Kancheepuram; Thanjavur|Tanjore; Nagercoil',
  Telangana: 'Hyderabad; Secunderabad; Warangal; Karimnagar; Nizamabad; Gachibowli; HITEC City',
  Tripura: 'Agartala',
  'Uttar Pradesh': 'Noida; Greater Noida; Lucknow; Kanpur; Ghaziabad; Varanasi|Banaras|Benares; Prayagraj|Allahabad; Agra; Meerut; Bareilly; Gorakhpur; Mathura; Aligarh; Moradabad',
  Uttarakhand: 'Dehradun; Haridwar; Roorkee; Haldwani; Rudrapur; Rishikesh',
  'West Bengal': 'Kolkata|Calcutta; Howrah; Durgapur; Asansol; Siliguri; Kharagpur; Haldia; Darjeeling',
};

const needsRegion = /^(?:anand|aurangabad|bilaspur|durgapur|kota|madras|mandi|puri|sagar|salem|tura|whitefield)$/;
const aliasKey = (text: string) => text.toLowerCase().replace(/[\s\p{Pd}]+/gu, ' ');
const aliasPattern = (text: string) => aliasKey(text).replaceAll(' ', '[\\s\\p{Pd}]+');
const catalog = new Map<string, { place: string; region: RegExp | null }>();
const cities = new Map<string, CityOption>();
for (const [region, regionCities] of Object.entries(placesByRegion)) {
  const regionNames = region.split('|');
  const regionPattern = new RegExp(`^(?:${regionNames.map(aliasPattern).join('|')})(?![\\p{L}\\p{N}])`, 'iu');
  for (const entry of regionCities ? [region, ...regionCities.split('; ')] : [region]) {
    const [place, ...aliases] = entry.split('|');
    const location = { place, region: entry === region ? null : regionPattern };
    if (entry !== region || /^(?:Chandigarh|Delhi|Delhi NCR|Puducherry)$/.test(place)) {
      cities.set(place, { name: place, aliases });
    }
    for (const alias of [place, ...aliases]) catalog.set(aliasKey(alias), location);
  }
}
const locationPattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...catalog.keys()]
  .sort((a, b) => b.length - a.length).map(aliasPattern).join('|')})(?![\\p{L}\\p{N}])`, 'giu');

const workLabel = /^(?:job\s+|work\s+|office\s+)?locations?\s*(?:[:：]|[–—-]\s)/i;
const workPhrase = /(?:^(?:(?:this|the|our)\s+(?:role|job|position)\s+(?:is\s+|will\s+be\s+)?|you\s+(?:will\s+|must\s+|can\s+)(?:be\s+)?|we(?:'re| are)\s+hiring\s+)?|\brequires?\s+you\s+to\s+(?:be\s+)?)(?:based\s+(?:in|at|out of)|work\s+(?:in|at|from|out of)|(?:hybrid|on[ -]?site)\s*(?:[:–—-]|\bin\b|\bat\b))/i;
const otherContext = /\b(?:not|never|except|excluding|travel(?:s|ling)?|headquarters|hq|(?:customers?|clients?)\s+(?:in|across)|support\s+(?:customers?|clients?)|reports?\s+to)\b/i;
const noTravel = /\bno\s+travel(?:ling)?\s+(?:is\s+)?required\b/gi;
const remoteIndia = /\b(?:remote(?:ly)?\s*(?:[-–—:,(]\s*)?(?:(?:within|in|from)\s+(?:anywhere\s+in\s+)?|anywhere\s+in\s+)?india|work\s+from\s+anywhere\s+in\s+india)\b/i;
const qualifier = /^\s*(?:[,(/]|\bin\b)\s*/i;
const foreignQualifier = /^(?:pakistan|japan|bangladesh|nepal|sri lanka|oregon|massachusetts|california|texas|usa|united states|uk|united kingdom|canada|australia)\b/i;
const clauseBreak = /\s*;\s*|(?<=[.!?])\s+|\s*,?\s+\b(?:but|while|whereas)\s+|\s*(?:,\s*|\band\s+)(?=(?:with\s+)?(?:travel\b|support\s+(?:customers?|clients?)\b|reports?\s+to\b|(?:headquarters|hq|not|except)\b))/i;
const bullet = /^(?:[-*•]|\d+[.)])\s+/;

function excerpt(text: string, index: number, length: number) {
  if (text.length <= 180) return text.trim();
  const start = Math.max(0, index - 64);
  const end = Math.min(text.length, Math.max(start + 180, index + length));
  return `${start ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

function* matchIndiaPlaces(text: string) {
  let regionQualifierEnd = -1;
  for (const match of text.matchAll(locationPattern)) {
    if (match.index < regionQualifierEnd) continue;
    const name = aliasKey(match[0]);
    const entry = catalog.get(name);
    if (!entry) continue;
    const end = match.index + match[0].length;
    const suffix = text.slice(end);
    const separator = qualifier.exec(suffix);
    const following = separator ? suffix.slice(separator[0].length) : '';
    if (foreignQualifier.test(following)) continue;
    const region = entry.region?.exec(following)?.[0];
    if (needsRegion.test(name) && !region && !/^india\b/i.test(following)) continue;
    if (region && separator) regionQualifierEnd = end + separator[0].length + region.length;
    yield { place: entry.place, index: match.index, length: match[0].length };
  }
}

export function indiaCity(name: string) {
  const place = catalog.get(aliasKey(name))?.place;
  return place ? cities.get(place) : undefined;
}

export function jobCities({ location, description }: Pick<JobListing, 'location' | 'description'>) {
  const names = new Set<string>();
  if (location) {
    for (const { place } of matchIndiaPlaces(location)) {
      if (cities.has(place)) names.add(place);
    }
  }
  for (const match of detectIndiaPlaces(description)) {
    if (match.kind === 'work' && cities.has(match.place)) names.add(match.place);
  }
  return names;
}

export function detectIndiaPlaces(description: string | null): IndiaPlaceMention[] {
  if (!description) return [];
  const found = new Map<string, IndiaPlaceMention>();
  let workList = false;
  for (const rawLine of description.split(/\r?\n|<\/?(?:br|p|li|div|ul|ol)\b[^>]*>/i)) {
    const line = rawLine.replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').trim();
    if (!line) continue;
    if (workLabel.test(line) && !line.replace(workLabel, '').trim()) {
      workList = true;
      continue;
    }
    const workBullet = workList && bullet.test(line);
    if (!workBullet) workList = false;
    for (const clause of line.replace(bullet, '').split(clauseBreak)) {
      const other = otherContext.test(clause.replace(noTravel, ''));
      const work = !other && (workBullet || workLabel.test(clause) || workPhrase.test(clause));
      const remote = remoteIndia.exec(clause);
      if (remote && !other && !/\b(?:no|outside|ineligible)\b/i.test(clause) && !found.has('remote-india')) {
        found.set('remote-india', { kind: 'remote-india', evidence: excerpt(clause, remote.index, remote[0].length) });
      }
      for (const { place, index, length } of matchIndiaPlaces(clause)) {
        if (!found.has(place) || (work && found.get(place)?.kind === 'mention')) {
          found.set(place, { kind: work ? 'work' : 'mention', place, evidence: excerpt(clause, index, length) });
        }
      }
    }
  }
  return [...found.values()];
}
