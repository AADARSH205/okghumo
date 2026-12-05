import type { Point } from '../components/TopographySvg';

export interface DestinationData {
  id: string;
  name: string;
  state: string;
  slug: string;
  activitiesCount: number;
  comingSoon?: boolean;
  priceFrom: string;
  highlight: string;
  image: string;
  prompt: string;
}

export interface ActivityCardData {
  activity_id: string;
  location: string;
  operatorName: string;
  name: string;
  tagline: string;
  originalPrice?: number;
  pricePerPerson: number;
  ageRange: string;
  weightRange: string;
  groupRule: string;
  grade: string;
  image: string;
  prompt: string;
}

export interface BaseSlotData {
  slot_id: string;
  activity_id: string;
  activityName: string;
  label: string;
  dayLabel: string;
  timeShort: string;
  meridiem: string;
  capacity: number;
  available: number;
  originalPrice?: number;
  pricePerPerson: number;
  image: string;
  holdPrompt: string;
}

export interface HeroWaypoint {
  id: string;
  label: string;
  x: number;
  y: number;
  major?: boolean;
}

export interface HeroPostcard {
  id: string;
  caption: string;
  image: string;
  left: string;
  top: string;
  rotate: string;
}

export interface MosaicZone {
  id: string;
  title: string;
  subtitle: string;
  image: string;
  prompt: string;
}

export interface RiverRouteStop {
  id: string;
  step: string;
  name: string;
  km: string;
  summary: string;
  tags: string[];
  x: number;
  y: number;
}

export interface TripStyleCard {
  id: string;
  tag: string;
  title: string;
  subtitle: string;
  image: string;
}

export interface PromiseCard {
  id: string;
  title: string;
  body: string;
  icon: 'shield' | 'clock' | 'waves' | 'mic' | 'compass' | 'check';
}

export interface TravellerPostcard {
  id: string;
  quote: string;
  note: string;
  author: string;
  trip: string;
  rating: string;
  stampTop: string;
  stampValue: string;
  rotate: string;
}

export interface FieldStory {
  id: string;
  title: string;
  excerpt: string;
  date: string;
  readTime: string;
  image: string;
}

export interface CalendarMonth {
  month: string;
  departures: number;
  heightPct: number;
  closed?: boolean;
  note: string;
}

export interface SafetyFaqItem {
  id: string;
  q: string;
  a: string;
}

const CDN = 'https://d1kxjw4xo8k4dx.cloudfront.net/uploads/images';

export const DESTINATIONS: DestinationData[] = [
  {
    id: 'rishikesh',
    name: 'Rishikesh',
    state: 'Uttarakhand',
    slug: '/rishikesh',
    activitiesCount: 160,
    priceFrom: 'From ₹500',
    highlight: '219m Maa Ganga, 117m Himalayan & 83m Jumpin Heights Bungee, 16km Rafting & Zipline',
    image: `${CDN}/rishikesh-destination-image.avif`,
    prompt: 'What bungee heights, river rafting stretches, zipline, and yoga experiences are in Rishikesh?',
  },
  {
    id: 'mussoorie',
    name: 'Mussoorie',
    state: 'Uttarakhand',
    slug: '/mussoorie',
    activitiesCount: 34,
    priceFrom: 'From ₹300',
    highlight: 'Skywing Paragliding, 60m Bungee Jump, HighFly Adventure Park & Kanatal Outdoors',
    image: `${CDN}/mussorie-destination-image.avif`,
    prompt: 'What adventure activities and prices are available in Mussoorie and Kanatal?',
  },
  {
    id: 'jaipur',
    name: 'Jaipur',
    state: 'Rajasthan',
    slug: '/jaipur',
    activitiesCount: 32,
    priceFrom: 'From ₹250',
    highlight: 'Private Heritage Tours, Jhalana & Jawai Leopard Safaris, Ranthambore, Hathi Gaon & Hot Air Balloon',
    image: `${CDN}/Jaipur+-+bucketlistt.com+(cities+page).webp`,
    prompt: 'What experiences and prices are available in Jaipur, Ranthambore, and Jawai?',
  },
  {
    id: 'tehri',
    name: 'Tehri',
    state: 'Uttarakhand',
    slug: '/tehri',
    activitiesCount: 12,
    priceFrom: 'From ₹300',
    highlight: 'Tehri Lake Paragliding, Flyboard, Parasailing, Jet Ski, Banana Ride & Silver Combo',
    image: `${CDN}/tehri-destination-image.avif`,
    prompt: 'What activities and prices are available in Tehri?',
  },
  {
    id: 'jim-corbett',
    name: 'Jim Corbett',
    state: 'Uttarakhand',
    slug: '/jim-corbett',
    activitiesCount: 6,
    priceFrom: 'From ₹1,600',
    highlight: '147m Bungy Jump, 104m Rooftop Bungee, 105m Slide & Jump, 127m Giant Swing & Couple Bungee',
    image: `${CDN}/jimcorbett.avif`,
    prompt: 'What bungee jumping locations and prices are in Goa, Manali, Jim Corbett, and Bir Billing?',
  },
  {
    id: 'goa',
    name: 'Goa',
    state: 'Goa',
    slug: '/goa',
    activitiesCount: 3,
    priceFrom: 'From ₹3,250',
    highlight: 'Indya Bungy 61m, Jumpin Heights Mayem Lake 60m Bungy & Tandem Bungy',
    image: `${CDN}/Goa-destination-image.avif`,
    prompt: 'What bungee jumping locations and prices are in Goa, Manali, Jim Corbett, and Bir Billing?',
  },
  {
    id: 'manali',
    name: 'Manali',
    state: 'Himachal Pradesh',
    slug: '/manali',
    activitiesCount: 2,
    priceFrom: 'From ₹3,500',
    highlight: '65m Freestyle Bungee (₹3,500) & 65m Tandem/Couple Bungee (₹6,000) with DSLR Video',
    image: `${CDN}/manali-image.avif`,
    prompt: 'What bungee jumping locations and prices are in Goa, Manali, Jim Corbett, and Bir Billing?',
  },
  {
    id: 'mount-abu',
    name: 'Mount Abu',
    state: 'Rajasthan',
    slug: '/mount-abu',
    activitiesCount: 2,
    priceFrom: 'From ₹35,399',
    highlight: 'Skydive India ~10,000 ft Tandem Skydive with Handcam (₹35,399) or Outside Cameraman (₹47,199)',
    image: `${CDN}/file_00000000100c81f5b89b0da01e70867f.avif`,
    prompt: 'What is the price and weight limit for skydiving in Mount Abu?',
  },
  {
    id: 'bir-billings',
    name: 'Bir Billing',
    state: 'Himachal Pradesh',
    slug: '/bir-billings',
    activitiesCount: 0,
    comingSoon: true,
    priceFrom: 'Coming Soon',
    highlight: 'Asia’s premier high-altitude cross-country paragliding ridge in Kangra Valley',
    image: `${CDN}/birblings-image.avif`,
    prompt: 'What bungee jumping locations and prices are in Goa, Manali, Jim Corbett, and Bir Billing?',
  },
];

export const ACTIVITIES: ActivityCardData[] = [
  // --- Rishikesh ---
  {
    activity_id: 'ACT_RAFTING_16KM',
    location: 'Rishikesh',
    operatorName: 'River Rafting · Shivpuri',
    name: '16 KM - River Rafting',
    tagline: 'Shivpuri to NIM Beach Grade III/III+ rapids with safety kayaker, helmets, life jackets & transport (With Video ₹1,250).',
    pricePerPerson: 1000,
    ageRange: '14–55 yrs',
    weightRange: '40–100 kg',
    groupRule: 'Max 6/raft',
    grade: 'Rishikesh · Grade III+',
    image: `${CDN}/1774815317587-nc19k1l1-WhatsApp_Image_2026-03-30_at_01.41.01__2_.jpeg`,
    prompt: 'Check 16km Shivpuri rafting availability for Saturday morning',
  },
  {
    activity_id: 'ACT_RAFTING_24KM',
    location: 'Rishikesh',
    operatorName: 'Dronecraft River Rafting',
    name: '16KM - Dronecraft River Rafting',
    tagline: 'Drone + DSLR cinematic video & edited reel, wetsuits, lounge lockers & safety kayak (24 KM Rafting ₹1,500).',
    pricePerPerson: 1590,
    ageRange: '14–55 yrs',
    weightRange: '40–100 kg',
    groupRule: 'Drone + Reel',
    grade: 'Rishikesh · Dronecraft',
    image: `${CDN}/1778438274357-vo3rvvw2-WhatsApp_Image_2026-05-11_at_00.07.43.jpeg`,
    prompt: 'Check 16km Shivpuri rafting availability for Saturday morning',
  },
  {
    activity_id: 'ACT_BUNGEE_83M',
    location: 'Rishikesh',
    operatorName: 'Jumpin Heights · Mohan Chatti',
    name: '83 Meters OG Bungee',
    tagline: 'Iconic fixed-platform canyon leap in Mohan Chatti with jump video & free Tapovan office pickup/drop.',
    originalPrice: 4500,
    pricePerPerson: 4300,
    ageRange: '12–55 yrs',
    weightRange: '40–110 kg strict',
    groupRule: 'Video Included',
    grade: 'Rishikesh · 83m OG',
    image: `${CDN}/1774810087476-ajumx55q-1773671626234-di2yqfh9-Jumpin_4.png`,
    prompt: 'Check 83m Jumpin Heights bungee eligibility and slots',
  },
  {
    activity_id: 'ACT_BUNGEE_117M',
    location: 'Rishikesh',
    operatorName: 'Himalayan Bungee · Shivpuri',
    name: 'Extreme Highest Bungee - 117M (With Video)',
    tagline: '117m Himalayan canyon jump in Shivpuri with free DSLR video & Tapovan pickup/drop (Without Video ₹4,200).',
    originalPrice: 5000,
    pricePerPerson: 4600,
    ageRange: '14–65 yrs',
    weightRange: '45–110 kg',
    groupRule: 'DSLR Video',
    grade: 'Rishikesh · 117m',
    image: `${CDN}/Extreme_Highest_Bungee_Image1.webp`,
    prompt: 'What other bungee heights, zipline, paramotoring, yoga, and bike rentals do you have in Rishikesh?',
  },
  {
    activity_id: 'ACT_MAA_GANGA_219M',
    location: 'Rishikesh',
    operatorName: 'Maa Ganga Bungee · Devprayag',
    name: 'Maa Ganga Bungee 219M (With Free Video)',
    tagline: 'India’s highest 219m canyon bungy jump with full-length DSLR video & 9 AM Tapovan pickup (Rooftop ₹7,000).',
    originalPrice: 6000,
    pricePerPerson: 5800,
    ageRange: '12–55 yrs',
    weightRange: '45–100 kg',
    groupRule: '219m Highest',
    grade: 'Rishikesh · 219m',
    image: `${CDN}/1778178286076-07y27jwu-IMG_3943.jpeg`,
    prompt: 'What other bungee heights, zipline, paramotoring, yoga, and bike rentals do you have in Rishikesh?',
  },
  {
    activity_id: 'ACT_SPLASH_109M',
    location: 'Rishikesh',
    operatorName: 'Splash Bungy · Shivpuri',
    name: 'Splash Bungee (109M)',
    tagline: '109m water-touch bungy in Shivpuri with free DSLR video & Tapovan pickup (85M Freestyle ₹3,000).',
    originalPrice: 4000,
    pricePerPerson: 3500,
    ageRange: '12–55 yrs',
    weightRange: '45–110 kg',
    groupRule: 'Water Touch',
    grade: 'Rishikesh · 109m',
    image: `${CDN}/1773674663099-jx03vx1p-Splash_2.png`,
    prompt: 'What other bungee heights, zipline, paramotoring, yoga, and bike rentals do you have in Rishikesh?',
  },
  {
    activity_id: 'ACT_GIANT_SWING',
    location: 'Rishikesh',
    operatorName: 'Himalayan Bungee · Shivpuri',
    name: 'Himalayan Giant Swing - 113M (With Video)',
    tagline: '113m canyon pendulum arc in Shivpuri with free video (Thrill Factory 45M Swing ₹1,350).',
    originalPrice: 1800,
    pricePerPerson: 1700,
    ageRange: '14–65 yrs',
    weightRange: '35–115 kg',
    groupRule: 'With Video',
    grade: 'Rishikesh · 113m Arc',
    image: 'https://d1kxjw4xo8k4dx.cloudfront.net/uploads/himalayan-113m-giant-swing-rishikesh.avif',
    prompt: 'Check Giant Swing availability and weight rules for Saturday',
  },
  {
    activity_id: 'ACT_THRILL_FACTORY_54M',
    location: 'Rishikesh',
    operatorName: 'Thrill Factory · Shivpuri',
    name: 'Freestyle Bungee Jump (54M)',
    tagline: 'Includes complimentary Drone + DSLR video & Thrill Café Tapovan pickup (55M Water Bungee ₹2,500).',
    originalPrice: 2500,
    pricePerPerson: 2000,
    ageRange: '12–45 yrs',
    weightRange: '40–100 kg',
    groupRule: 'Drone + DSLR',
    grade: 'Rishikesh · 54m',
    image: `${CDN}/1775171379924-is04bzfk-bungee.webp`,
    prompt: 'What other bungee heights, zipline, paramotoring, yoga, and bike rentals do you have in Rishikesh?',
  },
  {
    activity_id: 'ACT_ZIPLINE_GANGA',
    location: 'Rishikesh',
    operatorName: 'Zip Line Over Ganga · Shivpuri',
    name: 'Zipline over Ganga (800M)',
    tagline: 'Two-way 800m high-speed river crossing over emerald Ganga rapids operated by ex-Army instructors.',
    originalPrice: 2000,
    pricePerPerson: 1900,
    ageRange: '10+ yrs',
    weightRange: 'Up to 100 kg',
    groupRule: '800m 2-Way',
    grade: 'Rishikesh · Zipline',
    image: `${CDN}/1775171943203-sqipjed9-WhatsApp_Image_2026-04-03_at_04.48.27.jpeg`,
    prompt: 'What other bungee heights, zipline, paramotoring, yoga, and bike rentals do you have in Rishikesh?',
  },
  {
    activity_id: 'ACT_PARAMOTORING',
    location: 'Rishikesh',
    operatorName: 'Paramotoring · Rishikesh',
    name: 'Paramotoring - Mini Kitty Hawk (5–7 Mins)',
    tagline: 'Powered paragliding over Ganga foothills with GoPro raw video (10–12m Kitty Hawk ₹4,099; Explorer ₹6,699).',
    originalPrice: 3000,
    pricePerPerson: 2799,
    ageRange: '5+ yrs',
    weightRange: 'Max 130 kg',
    groupRule: 'GoPro Video',
    grade: 'Rishikesh · Air',
    image: `${CDN}/1777095367056-zn2wwahk-WhatsApp_Image_2026-04-25_at_10.43.22__1_.jpeg`,
    prompt: 'What other bungee heights, zipline, paramotoring, yoga, and bike rentals do you have in Rishikesh?',
  },
  {
    activity_id: 'ACT_HAP_PARK',
    location: 'Rishikesh',
    operatorName: 'HAP - Hikers Adventure Park',
    name: 'Roller Coaster Zipline, Go-Kart & Paintball',
    tagline: 'Go-Kart 3 rounds (₹800), Paintball (₹800), Sky Cycle (₹600) & Roller Coaster Zipline (₹1,600; Combo ₹2,300).',
    pricePerPerson: 800,
    ageRange: '4–65 yrs',
    weightRange: 'Up to 120 kg',
    groupRule: '27 Park Rides',
    grade: 'Rishikesh · Park',
    image: `${CDN}/1787837362905-3rt36wl5-WhatsApp_Image_2026-08-27_at_18.55.50.avif`,
    prompt: 'What other bungee heights, zipline, paramotoring, yoga, and bike rentals do you have in Rishikesh?',
  },
  {
    activity_id: 'ACT_CLIFF_CAMP',
    location: 'Rishikesh',
    operatorName: 'Triveni Ghat · Wellness & Culture',
    name: 'Front Row Seats at Ganga Aarti (Triveni Ghat)',
    tagline: 'Reserved front-row seating beside the priests at Maha Ganga Aarti (Aerial Hammock Yoga ₹1,000; Bike Rental ₹500).',
    pricePerPerson: 500,
    ageRange: 'All ages',
    weightRange: 'No limit',
    groupRule: 'Gentle / Family',
    grade: 'Rishikesh · Aarti',
    image: `${CDN}/GangaArtiImage7.webp`,
    prompt: 'Tell me about Front Row Seats at Ganga Aarti for family',
  },

  // --- Mussoorie ---
  {
    activity_id: 'ACT_MUSSOORIE_PARAGLIDING',
    location: 'Mussoorie',
    operatorName: 'Skywing Adventure · Mussoorie',
    name: 'Paragliding (Short Fly 1–3m / High Fly 5–15m)',
    tagline: 'Tandem Himalayan valley flight with certified pilot (Short Fly ₹1,500 · High Fly 5–15 mins ₹3,500).',
    pricePerPerson: 1500,
    ageRange: '12–60 yrs',
    weightRange: '35–95 kg',
    groupRule: 'Tandem Pilot',
    grade: 'Mussoorie · Air',
    image: `${CDN}/Paragliding-with-skywing-adventure.webp`,
    prompt: 'What adventure activities and prices are available in Mussoorie and Kanatal?',
  },
  {
    activity_id: 'ACT_MUSSOORIE_BUNGEE',
    location: 'Mussoorie',
    operatorName: 'Skywing Bungee & HighFly Park',
    name: 'Bungee Jump (60 Meter) & HighFly Park',
    tagline: '60m Mussoorie valley bungee (₹3,000), plus HighFly 105ft Swing (₹1,500), 600m Zipline (₹1,500) & Kanatal Combos.',
    pricePerPerson: 3000,
    ageRange: '12–55 yrs',
    weightRange: '40–105 kg',
    groupRule: '60m Valley',
    grade: 'Mussoorie · 60m',
    image: `${CDN}/BungeeJump(60meter).webp`,
    prompt: 'What adventure activities and prices are available in Mussoorie and Kanatal?',
  },

  // --- Jaipur ---
  {
    activity_id: 'ACT_JAIPUR_HERITAGE',
    location: 'Jaipur',
    operatorName: 'Jaipur Heritage & Cycle Tours',
    name: 'Private Full-Day Jaipur Heritage Tour',
    tagline: 'Hawa Mahal, Amer & Pink City guided tour (₹3,000; 2-Day Royal Jaipur ₹5,000; Heritage Cycling ₹3,000; Tuk-Tuk ₹2,000).',
    originalPrice: 3500,
    pricePerPerson: 3000,
    ageRange: 'All ages',
    weightRange: 'Private Tour',
    groupRule: 'Full Day',
    grade: 'Jaipur · Heritage',
    image: `${CDN}/1784110816232-ijq1f1cg-East_facade_Hawa_Mahal_Jaipur_from_ground_level__July_2022__-_img_01.jpg`,
    prompt: 'What experiences and prices are available in Jaipur, Ranthambore, and Jawai?',
  },
  {
    activity_id: 'ACT_JAIPUR_SAFARI',
    location: 'Jaipur',
    operatorName: 'Jhalana, Ranthambore & Jawai Safaris',
    name: 'Jhalana Leopard Safari & Ranthambore Gypsy',
    tagline: 'Jhalana Leopard Safari (₹1,500), Ranthambore Gypsy/Canter (₹1,700–₹2,500) & Jawai Private Gypsy Leopard Safari (₹4,000).',
    pricePerPerson: 1500,
    ageRange: '5–75 yrs',
    weightRange: '4x4 Gypsy',
    groupRule: 'Wildlife Safari',
    grade: 'Jaipur · Safari',
    image: `${CDN}/1786634775700-vj20nufn-Jhalana_Leopard_Safari_1__1__compressed.avif`,
    prompt: 'What experiences and prices are available in Jaipur, Ranthambore, and Jawai?',
  },
  {
    activity_id: 'ACT_JAIPUR_BALLOON',
    location: 'Jaipur',
    operatorName: 'Hot Air Balloon & Hathi Gaon · Jaipur',
    name: 'Hot Air Balloon Flight - Jaipur',
    tagline: 'Sunrise flight over Amber forts & Aravalli hills (₹17,000 Adult / ₹11,788 Child; Hathi Gaon Elephant Sanctuary ₹3,000).',
    originalPrice: 17688,
    pricePerPerson: 17000,
    ageRange: '5–70 yrs',
    weightRange: 'Sunrise Slot',
    groupRule: '60 Min Flight',
    grade: 'Jaipur · Balloon',
    image: `${CDN}/1786716674403-dpudy7c8-images__4_.avif`,
    prompt: 'What experiences and prices are available in Jaipur, Ranthambore, and Jawai?',
  },

  // --- Tehri ---
  {
    activity_id: 'ACT_TEHRI_WATERSPORTS',
    location: 'Tehri',
    operatorName: 'Tehri Water Sports · Tehri Lake',
    name: 'Silver Combo: Jet Ski + Speed Boat + Banana Ride',
    tagline: 'Full-lake Jet Ski, Speed Boat & Banana/Bumper Ride (₹1,600; Flyboard ₹3,500; Paragliding ₹4,000; Parasailing ₹2,500).',
    pricePerPerson: 1600,
    ageRange: '10–60 yrs',
    weightRange: 'Life Jacket Incl.',
    groupRule: '12 Lake Sports',
    grade: 'Tehri · Water',
    image: `${CDN}/1796467847496-c0xkzvhs-sheet223-silver-combo-jet-ski-ride-full-lake-spee-tehri-lake-water-sports-combo-1.avif`,
    prompt: 'What activities and prices are available in Tehri?',
  },

  // --- Jim Corbett ---
  {
    activity_id: 'ACT_CORBETT_BUNGEE',
    location: 'Jim Corbett',
    operatorName: 'Himalayan Bungee · Jim Corbett',
    name: 'Bungy Jump - 147M (With Video)',
    tagline: '147m towering forest bungy with DSLR video (104m Rooftop ₹3,500; 105m Slide & Jump ₹4,200; 127m Giant Swing ₹1,600).',
    originalPrice: 6000,
    pricePerPerson: 5800,
    ageRange: '14–65 yrs',
    weightRange: '45–110 kg',
    groupRule: 'Video Included',
    grade: 'Jim Corbett · 147m',
    image: `${CDN}/1784194647573-h7nugryw-DSC00339_-_Copy__3_.jpg`,
    prompt: 'What bungee jumping locations and prices are in Goa, Manali, Jim Corbett, and Bir Billing?',
  },

  // --- Goa ---
  {
    activity_id: 'ACT_GOA_BUNGEE',
    location: 'Goa',
    operatorName: 'Indya Bungy & Jumpin Heights · Goa',
    name: 'Bungy Jumping - 61M Goa & Mayem Lake 60M',
    tagline: 'Indya Bungy 61m with video & certificate (₹3,250) plus Jumpin Heights Mayem Lake 60m (₹4,500) & Tandem (₹7,500).',
    originalPrice: 3750,
    pricePerPerson: 3250,
    ageRange: '12–55 yrs',
    weightRange: '35–110 kg',
    groupRule: 'Video + Cert',
    grade: 'Goa · 61m Bungy',
    image: `${CDN}/1789800449879-qx3ux52l-freecompress-DSCN3371.webp`,
    prompt: 'What bungee jumping locations and prices are in Goa, Manali, Jim Corbett, and Bir Billing?',
  },

  // --- Manali ---
  {
    activity_id: 'ACT_MANALI_BUNGEE',
    location: 'Manali',
    operatorName: 'Manali Bungee · Himachal Pradesh',
    name: 'Normal / Freestyle Bungee - 65 Meter',
    tagline: 'Snow-peak Himalayan canyon jump in Manali with complimentary DSLR video (Tandem / Couple 65m Bungee ₹6,000).',
    originalPrice: 4500,
    pricePerPerson: 3500,
    ageRange: '14–65 yrs',
    weightRange: '35–120 kg',
    groupRule: 'DSLR Video',
    grade: 'Manali · 65m',
    image: `${CDN}/1775173358100-6cdzv5wy-manali_bunge.jpg`,
    prompt: 'What bungee jumping locations and prices are in Goa, Manali, Jim Corbett, and Bir Billing?',
  },

  // --- Mount Abu ---
  {
    activity_id: 'ACT_MOUNT_ABU_SKYDIVE',
    location: 'Mount Abu',
    operatorName: 'Skydive India · Manpur Airstrip',
    name: 'Tandem Skydive + Handcam Video (~10,000 ft)',
    tagline: '200 km/h freefall over Aravalli peaks with USPA tandem instructor, handcam video & certificate (Outside Cam ₹47,199).',
    pricePerPerson: 35399,
    ageRange: '12+ yrs',
    weightRange: 'Max 113 kg',
    groupRule: '10,000 ft Jump',
    grade: 'Mount Abu · Skydive',
    image: `${CDN}/1788765966593-211v3t5t-Screenshot_2026-07-17_095539.avif`,
    prompt: 'What is the price and weight limit for skydiving in Mount Abu?',
  },
];

export const BASE_SLOTS: BaseSlotData[] = [
  {
    slot_id: 'SLOT_RAFT_0900',
    activity_id: 'ACT_RAFTING_16KM',
    activityName: '16 KM - River Rafting (Shivpuri → NIM Beach)',
    label: 'Sat 09:00 AM',
    dayLabel: 'Saturday',
    timeShort: '09:00',
    meridiem: 'Sat AM',
    capacity: 12,
    available: 10,
    pricePerPerson: 1000,
    image: `${CDN}/1774815317587-nc19k1l1-WhatsApp_Image_2026-03-30_at_01.41.01__2_.jpeg`,
    holdPrompt: 'Hold 4 seats for Sat 09:00 AM 16km Shivpuri rafting',
  },
  {
    slot_id: 'SLOT_RAFT_1030',
    activity_id: 'ACT_RAFTING_16KM',
    activityName: '16 KM - River Rafting (Shivpuri → NIM Beach)',
    label: 'Sat 10:30 AM',
    dayLabel: 'Saturday',
    timeShort: '10:30',
    meridiem: 'Sat AM',
    capacity: 12,
    available: 9,
    pricePerPerson: 1000,
    image: `${CDN}/1774815653128-v5lychj6-WhatsApp_Image_2026-03-30_at_01.50.36.jpeg`,
    holdPrompt: 'Please hold 6 seats for 10:30 AM rafting',
  },
  {
    slot_id: 'SLOT_RAFT_1300',
    activity_id: 'ACT_RAFTING_16KM',
    activityName: '16 KM - River Rafting (Shivpuri → NIM Beach)',
    label: 'Sat 01:00 PM',
    dayLabel: 'Saturday',
    timeShort: '01:00',
    meridiem: 'Sat PM',
    capacity: 12,
    available: 3,
    pricePerPerson: 1000,
    image: `${CDN}/1778438274357-vo3rvvw2-WhatsApp_Image_2026-05-11_at_00.07.43.jpeg`,
    holdPrompt: 'Hold 3 seats at 1:00 PM for 16km Shivpuri rafting',
  },
  {
    slot_id: 'SLOT_RAFT_1500',
    activity_id: 'ACT_RAFTING_16KM',
    activityName: '16 KM - River Rafting (Shivpuri → NIM Beach)',
    label: 'Sat 03:00 PM',
    dayLabel: 'Saturday',
    timeShort: '03:00',
    meridiem: 'Sat PM',
    capacity: 12,
    available: 1,
    pricePerPerson: 1000,
    image: `${CDN}/1774815269251-o43q8wfz-WhatsApp_Image_2026-03-30_at_01.41.01__3_.jpeg`,
    holdPrompt: 'Check Sat 03:00 PM rafting availability',
  },
  {
    slot_id: 'SLOT_RAFT_1630',
    activity_id: 'ACT_RAFTING_16KM',
    activityName: '16 KM - River Rafting (Shivpuri → NIM Beach)',
    label: 'Sat 04:30 PM',
    dayLabel: 'Saturday',
    timeShort: '04:30',
    meridiem: 'Sat PM',
    capacity: 12,
    available: 6,
    pricePerPerson: 1000,
    image: `${CDN}/1773658867593-8f8lhgnk-jackalope-west-02HBQ2w_yak-unsplash.jpg`,
    holdPrompt: 'Hold 4 seats for Sat 04:30 PM rafting',
  },
  {
    slot_id: 'SLOT_RAFT_SUN_0900',
    activity_id: 'ACT_RAFTING_16KM',
    activityName: '16 KM - River Rafting (Shivpuri → NIM Beach)',
    label: 'Sun 09:00 AM',
    dayLabel: 'Sunday',
    timeShort: '09:00',
    meridiem: 'Sun AM',
    capacity: 12,
    available: 4,
    pricePerPerson: 1000,
    image: `${CDN}/1775153911794-6m99hv30-Rafting_by_____________________________500px.jpg`,
    holdPrompt: 'Hold 4 seats for Sun 09:00 AM rafting',
  },
  {
    slot_id: 'SLOT_BUNGEE_1130',
    activity_id: 'ACT_BUNGEE_83M',
    activityName: '83 Meters OG Bungee (Jumpin Heights)',
    label: 'Sat 11:30 AM Bungee',
    dayLabel: 'Saturday',
    timeShort: '11:30',
    meridiem: 'Sat AM',
    capacity: 10,
    available: 6,
    originalPrice: 4500,
    pricePerPerson: 4300,
    image: `${CDN}/1774810087476-ajumx55q-1773671626234-di2yqfh9-Jumpin_4.png`,
    holdPrompt: 'Hold 2 seats for Sat 11:30 AM 83m bungee (weights 62kg, 68kg)',
  },
];

export const HERO_WAYPOINTS: HeroWaypoint[] = [
  { id: 'wp-devprayag', label: 'Devprayag · 219m Bungy', x: 180, y: 195 },
  { id: 'wp-kaudiyala', label: 'Kaudiyala · 36km', x: 380, y: 270 },
  { id: 'wp-marine', label: 'Marine Drive · 24km', x: 560, y: 230 },
  { id: 'wp-shivpuri', label: 'Shivpuri · 16km & 117m', x: 760, y: 310, major: true },
  { id: 'wp-golf', label: 'Golf Course & 800m Zip', x: 930, y: 245 },
  { id: 'wp-mohanchatti', label: 'Mohan Chatti · 83m OG', x: 1110, y: 325, major: true },
  { id: 'wp-tapovan', label: 'Tapovan & Triveni Base', x: 1265, y: 265, major: true },
  { id: 'wp-nim', label: 'NIM Beach Finish', x: 1410, y: 350 },
];

export const HERO_ROUTE_POINTS: Point[] = HERO_WAYPOINTS.map(({ x, y }) => ({ x, y }));

export const HERO_POSTCARDS: HeroPostcard[] = [
  {
    id: 'pc-1',
    caption: '16km Rafting · ₹1,000',
    image: `${CDN}/1774815317587-nc19k1l1-WhatsApp_Image_2026-03-30_at_01.41.01__2_.jpeg`,
    left: '4%',
    top: '13%',
    rotate: '-6deg',
  },
  {
    id: 'pc-2',
    caption: '83m OG Bungee · ₹4,300',
    image: `${CDN}/1774810087476-ajumx55q-1773671626234-di2yqfh9-Jumpin_4.png`,
    left: '19.5%',
    top: '10%',
    rotate: '4deg',
  },
  {
    id: 'pc-3',
    caption: '117m Himalayan · ₹4,600',
    image: `${CDN}/Extreme_Highest_Bungee_Image1.webp`,
    left: '35%',
    top: '14%',
    rotate: '-3deg',
  },
  {
    id: 'pc-4',
    caption: 'Mount Abu Skydive',
    image: `${CDN}/1788765966593-211v3t5t-Screenshot_2026-07-17_095539.avif`,
    left: '50.5%',
    top: '10%',
    rotate: '5deg',
  },
  {
    id: 'pc-5',
    caption: 'Jaipur & 9 Cities',
    image: `${CDN}/Jaipur+-+bucketlistt.com+(cities+page).webp`,
    left: '66%',
    top: '13%',
    rotate: '-4deg',
  },
];

// All 9 Bucketlistt Locations displayed in the Mosaic grid (plus Bir Billing badge in Rishikesh/Manali)
export const MOSAIC_ZONES: MosaicZone[] = [
  {
    id: 'mz-rishikesh',
    title: 'Rishikesh · Uttarakhand',
    subtitle: '160 experiences · Rafting ₹600 · Bungee ₹2,000–₹5,800',
    image: `${CDN}/rishikesh-destination-image.avif`,
    prompt: 'What other bungee heights, zipline, paramotoring, yoga, and bike rentals do you have in Rishikesh?',
  },
  {
    id: 'mz-mussoorie',
    title: 'Mussoorie & Kanatal',
    subtitle: '34 activities · Paragliding ₹1,500 · 60m Bungee ₹3,000',
    image: `${CDN}/mussorie-destination-image.avif`,
    prompt: 'What adventure activities and prices are available in Mussoorie and Kanatal?',
  },
  {
    id: 'mz-jaipur',
    title: 'Jaipur · Rajasthan',
    subtitle: '32 tours · Leopard Safari ₹1,500 · Heritage ₹3,000',
    image: `${CDN}/Jaipur+-+bucketlistt.com+(cities+page).webp`,
    prompt: 'What experiences and prices are available in Jaipur, Ranthambore, and Jawai?',
  },
  {
    id: 'mz-tehri',
    title: 'Tehri Lake',
    subtitle: '12 water sports · Jet Ski ₹500 · Flyboard ₹3,500',
    image: `${CDN}/tehri-destination-image.avif`,
    prompt: 'What activities and prices are available in Tehri?',
  },
  {
    id: 'mz-corbett',
    title: 'Jim Corbett',
    subtitle: '6 jumps · 147m Bungy ₹5,800 · 127m Swing ₹1,600',
    image: `${CDN}/jimcorbett.avif`,
    prompt: 'What bungee jumping locations and prices are in Goa, Manali, Jim Corbett, and Bir Billing?',
  },
  {
    id: 'mz-goa',
    title: 'Goa · 61m & Mayem Lake',
    subtitle: '3 jumps · Indya Bungy ₹3,250 · Jumpin Heights ₹4,500',
    image: `${CDN}/1789800449879-qx3ux52l-freecompress-DSCN3371.webp`,
    prompt: 'What bungee jumping locations and prices are in Goa, Manali, Jim Corbett, and Bir Billing?',
  },
  {
    id: 'mz-manali-bir',
    title: 'Manali & Bir Billing',
    subtitle: '65m Manali Bungee ₹3,500 · Bir Billing (Coming Soon)',
    image: `${CDN}/manali-image.avif`,
    prompt: 'What bungee jumping locations and prices are in Goa, Manali, Jim Corbett, and Bir Billing?',
  },
  {
    id: 'mz-mount-abu',
    title: 'Mount Abu Skydiving',
    subtitle: '10,000 ft Tandem Skydive · ₹35,399 with Video',
    image: `${CDN}/file_00000000100c81f5b89b0da01e70867f.avif`,
    prompt: 'What is the price and weight limit for skydiving in Mount Abu?',
  },
];

export const RIVER_ROUTE_STOPS: RiverRouteStop[] = [
  {
    id: 'rs-1',
    step: '01',
    name: 'Awas Vikas & Tapovan Pickup',
    km: 'KM 0 · 30 Min Prior',
    summary: 'Free Tapovan pickup and reporting at 901 Awas Vikas, Rishikesh, with weight verification, imported life jacket, helmet, and dry-bag prep.',
    tags: ['Pay 10% to book', 'Free Tapovan pickup', '+91 85118 38237'],
    x: 105,
    y: 110,
  },
  {
    id: 'rs-2',
    step: '02',
    name: 'Shivpuri Put-In & 117m Bungee Hub',
    km: 'KM 2 · Shivpuri',
    summary: '16 KM River Rafting launch (₹1,000 / With Video ₹1,250 / Dronecraft ₹1,590) alongside Himalayan 117m Bungee (₹4,600) & Splash 109m (₹3,500).',
    tags: ['16km Rafting ₹1,000', '117m Bungee ₹4,600', '109m Splash ₹3,500'],
    x: 195,
    y: 195,
  },
  {
    id: 'rs-3',
    step: '03',
    name: 'Roller Coaster, Golf Course & 800m Zipline',
    km: 'KM 7 · Grade III+',
    summary: 'Signature Grade III+ standing waves paired with the 800m two-way Zipline Over Ganga (₹1,900) operated by ex-Army specialists.',
    tags: ['Grade III+', '800m Zipline ₹1,900', 'Safety Kayaker'],
    x: 285,
    y: 295,
  },
  {
    id: 'rs-4',
    step: '04',
    name: 'Mohan Chatti Jumpin Heights Ridge',
    km: 'KM 10 · 83m OG Platform',
    summary: '83 Meters OG Bungee (₹4,300), 83M Valley Rope Jump (₹4,300), Couple Bungee (₹6,500) & Flying Fox Tandem (₹2,300), with a strict 40–110 kg check.',
    tags: ['83m OG Bungee ₹4,300', '40–110 kg strict', 'Flying Fox ₹2,300'],
    x: 385,
    y: 255,
  },
  {
    id: 'rs-5',
    step: '05',
    name: 'Thrill Factory, HAP Park & Paramotoring',
    km: 'KM 13 · Adventure Corridor',
    summary: '54m Freestyle Bungee (₹2,000), Go-Kart & Paintball (₹800), Kitty Hawk Paramotoring (₹2,799), and Devprayag 219m Maa Ganga Bungee (₹5,800).',
    tags: ['54m Bungee ₹2,000', 'Paramotoring ₹2,799', '219m Maa Ganga ₹5,800'],
    x: 445,
    y: 390,
  },
  {
    id: 'rs-6',
    step: '06',
    name: 'NIM Beach Finish & Triveni Ganga Aarti',
    km: 'KM 16 · Evening Ghat',
    summary: 'Rafting take-out at NIM Beach followed by Aerial Hammock Yoga (₹1,000) and Front Row Seats at Triveni Ghat Ganga Aarti (₹500).',
    tags: ['Ganga Aarti ₹500', 'Aerial Yoga ₹1,000', '24h Free Cancel'],
    x: 505,
    y: 495,
  },
];

export const TRIP_STYLES: TripStyleCard[] = [
  {
    id: 'ts-bungee',
    tag: '01 · Bungee Jumping',
    title: '54m to 219m Canyon Jumps',
    subtitle: 'Rishikesh (83m ₹4,300 · 109m ₹3,500 · 117m ₹4,600 · 219m ₹5,800), Corbett 147m, Manali 65m & Goa 61m.',
    image: `${CDN}/JumpingHeightsImage.webp`,
  },
  {
    id: 'ts-rafting',
    tag: '02 · Whitewater Rafting',
    title: '12km to 70km Ganga Runs',
    subtitle: '12 KM (₹600), 16 KM Shivpuri (₹1,000), Dronecraft 16 KM (₹1,590), 24 KM (₹1,500) & 36 KM (₹3,500).',
    image: `${CDN}/1774815653128-v5lychj6-WhatsApp_Image_2026-03-30_at_01.50.36.jpeg`,
  },
  {
    id: 'ts-air',
    tag: '03 · Sky & Paragliding',
    title: 'Skydive, Paramotor & Balloon',
    subtitle: 'Mount Abu 10,000 ft Skydive (₹35,399), Mussoorie Paragliding (₹1,500), Tehri Paragliding (₹4,000) & Jaipur Balloon (₹17,000).',
    image: `${CDN}/Paragliding-with-skywing-adventure.webp`,
  },
  {
    id: 'ts-zipline',
    tag: '04 · Zipline & Swings',
    title: '800m Ganga Zip & 113m Swing',
    subtitle: 'Zipline Over Ganga (₹1,900), Himalayan 113m Giant Swing (₹1,700), Roller Coaster Zipline (₹1,600) & Flying Fox (₹2,300).',
    image: `${CDN}/1775171876830-ff6xx1ky-zipline.jpeg`,
  },
  {
    id: 'ts-safari',
    tag: '05 · Heritage & Wildlife',
    title: 'Jaipur Safaris & Tours',
    subtitle: 'Jhalana Leopard Safari (₹1,500), Ranthambore Gypsy (₹2,500), Jawai Safari (₹4,000), Heritage Tour (₹3,000) & Hathi Gaon.',
    image: `${CDN}/1786634802467-ud7913zy-jaipur-tiger-safari_compressed.avif`,
  },
  {
    id: 'ts-lake-wellness',
    tag: '06 · Lake, Bikes & Aarti',
    title: 'Tehri Water Sports & Ghat',
    subtitle: 'Tehri Flyboard (₹3,500) & Jet Ski (₹500), Royal Enfield Rentals (₹1,300), Aerial Yoga (₹1,000) & Triveni Ganga Aarti (₹500).',
    image: `${CDN}/tehri-water-sports.avif`,
  },
];

export const KEY_METRICS = [
  { value: '14,540+', label: 'Happy explorers across 9 Indian destinations (4.9★ Google Rating)' },
  { value: '252', label: 'Verified experiences across 47+ certified adventure partners' },
  { value: '10%', label: 'Pay 10% online to reserve, and pay the balance at the site' },
  { value: '24×7', label: 'Hinglish, English & WhatsApp AI desk with 24h free cancellation' },
];

export const OKGHUMO_PROMISES: PromiseCard[] = [
  {
    id: 'pr-1',
    title: 'Pay Only 10% To Reserve',
    body: 'Lock live slots with a 15-minute AI hold or reserve on Bucketlistt rates by paying just 10% upfront and the rest at the reporting desk.',
    icon: 'check',
  },
  {
    id: 'pr-2',
    title: 'Server-Verified Weight & Age Gates',
    body: 'Strict platform limits (40–110 kg on 83m Jumpin Heights Bungee, 45–110 kg on 117m Himalayan Bungee) are checked before you travel.',
    icon: 'shield',
  },
  {
    id: 'pr-3',
    title: 'Atomic 15-Minute Seat Holds',
    body: 'Holds decrement live MongoDB slot inventory in an ACID transaction and resize cleanly from 6 to 9 guests (with group discounts for 8+).',
    icon: 'clock',
  },
  {
    id: 'pr-4',
    title: '24×7 Voice & WhatsApp Desk',
    body: 'Instant mobile tickets, Tapovan pickup pins, and Hinglish/English support on Web, Voice, and WhatsApp (+91 85118 38237).',
    icon: 'mic',
  },
  {
    id: 'pr-5',
    title: '100% Weather & 24h Refund Policy',
    body: 'Cancel 24+ hours prior for a 100% refund on standard activities, or shift batches automatically via DNC-safe WhatsApp updates if water levels rise.',
    icon: 'waves',
  },
  {
    id: 'pr-6',
    title: '47+ Certified Operators Across 9 Cities',
    body: 'Verified partners across Rishikesh, Mussoorie, Jaipur, Tehri, Jim Corbett, Goa, Manali, Mount Abu, and Bir Billing, with zero hidden charges.',
    icon: 'compass',
  },
];

export const TRAVELLER_POSTCARDS: TravellerPostcard[] = [
  {
    id: 'tp-1',
    quote: 'Resized from 6 to 9 seats on 16 KM Shivpuri Rafting (₹1,000/person) mid-drive.',
    note: 'Three friends joined past Haridwar. The AI checked live capacity, resized our 10:30 AM hold cleanly, and shared the Tapovan pickup pin on WhatsApp.',
    author: 'Rohit Verma',
    trip: 'Rishikesh · 16 KM Rafting',
    rating: '★★★★★',
    stampTop: 'Rafting',
    stampValue: '₹1,000',
    rotate: '-2deg',
  },
  {
    id: 'tp-2',
    quote: 'Flagged the 40 kg limit on 83m OG Bungee before we drove to Mohan Chatti.',
    note: 'Saved my 38 kg cousin a wasted canyon trip and switched him straight to the 113M Himalayan Giant Swing (₹1,700 with video, 35 kg min).',
    author: 'Kabir Das',
    trip: 'Rishikesh · 83m Bungee → 113m Swing',
    rating: '★★★★★',
    stampTop: 'Safety',
    stampValue: '40kg',
    rotate: '1.8deg',
  },
  {
    id: 'tp-3',
    quote: 'Escalated my pregnancy note and arranged Front Row Triveni Ganga Aarti.',
    note: 'No bot pushiness: it paused the rafting hold immediately, connected the operator, and booked reserved front-row Ganga Aarti seats (₹500).',
    author: 'Meera Joshi',
    trip: 'Rishikesh · Triveni Ghat Aarti',
    rating: '★★★★★',
    stampTop: 'Care',
    stampValue: '₹500',
    rotate: '-1.2deg',
  },
  {
    id: 'tp-4',
    quote: 'Booked Jaipur Jhalana Leopard Safari & Mount Abu Skydive from one desk.',
    note: 'Crystal-clear pricing with zero hidden fees, instant WhatsApp confirmation, and DNC-safe slot updates throughout our Rajasthan & Uttarakhand trip.',
    author: 'Vikram Singh',
    trip: 'Jaipur & Mount Abu · 4.9★ Rated',
    rating: '★★★★★',
    stampTop: 'Verified',
    stampValue: '9 Cities',
    rotate: '2.2deg',
  },
];

export const FIELD_STORIES: FieldStory[] = [
  {
    id: 'fs-1',
    title: 'Choosing your Rishikesh jump: 54m Thrill Factory, 83m OG, 109m Splash, 117m Himalayan, or 219m Maa Ganga',
    excerpt: 'Compare exact heights, weight floors (40–110 kg vs 45–100 kg), free Tapovan pickup timings, and included DSLR/Drone video packages before you book.',
    date: 'Rishikesh Guide',
    readTime: '4 min read',
    image: `${CDN}/MaaGangaBungee.webp`,
  },
  {
    id: 'fs-2',
    title: '12 KM (₹600) vs 16 KM Shivpuri (₹1,000) vs Dronecraft (₹1,590) & 24 KM Marine Drive (₹1,500)',
    excerpt: 'Which Ganga rapid stretch fits first-timers, families, and thrill-seekers, and why arriving 30 minutes early keeps Saturday batches smooth.',
    date: 'River Dispatch',
    readTime: '3 min read',
    image: `${CDN}/1786019217626-naazssmo-8c.avif`,
  },
  {
    id: 'fs-3',
    title: 'Beyond Rishikesh: Tehri Flyboarding, Mussoorie Skywing, Jaipur Leopard Safaris & Mount Abu 10,000 ft Skydiving',
    excerpt: 'How 252 hand-picked experiences across Uttarakhand, Rajasthan, Goa, and Himachal let you reserve with just 10% upfront.',
    date: 'All-India Explorer',
    readTime: '4 min read',
    image: `${CDN}/1788765994973-mtl7g79n-Screenshot_2026-07-16_155908.avif`,
  },
];

export const RIVER_CALENDAR_MONTHS: CalendarMonth[] = [
  { month: 'Jan', departures: 18, heightPct: 54, note: 'Wetsuits provided · Jaipur Balloon & Safaris peak' },
  { month: 'Feb', departures: 24, heightPct: 68, note: 'Clear Himalayan canyon & Mount Abu skydive skies' },
  { month: 'Mar', departures: 32, heightPct: 86, note: 'Peak spring Shivpuri Grade III+ & Holi batches' },
  { month: 'Apr', departures: 36, heightPct: 95, note: 'High weekend demand across Rishikesh, Tehri & Mussoorie' },
  { month: 'May', departures: 38, heightPct: 100, note: 'Warmest snowmelt rapids & Manali 65m bungee' },
  { month: 'Jun', departures: 26, heightPct: 72, note: 'Pre-monsoon final rafting weeks' },
  { month: 'Jul', departures: 0, heightPct: 14, closed: true, note: 'MONSOON_CLOSED (Ganga Rafting closed)' },
  { month: 'Aug', departures: 0, heightPct: 14, closed: true, note: 'MONSOON_CLOSED (Ganga Rafting closed)' },
  { month: 'Sep', departures: 0, heightPct: 14, closed: true, note: 'MONSOON_CLOSED (Reopens late Sep / Oct)' },
  { month: 'Oct', departures: 34, heightPct: 90, note: 'Post-monsoon emerald Ganga & Goa bungy reopen' },
  { month: 'Nov', departures: 30, heightPct: 82, note: 'Crisp visibility for Paramotoring, Skydive & Jawai' },
  { month: 'Dec', departures: 22, heightPct: 62, note: 'Winter wetsuits included · Rajasthan peak season' },
];

export const SAFETY_FAQS: SafetyFaqItem[] = [
  {
    id: 'faq-locations-prices',
    q: 'Which destinations and exact prices are available on the platform?',
    a: 'We cover 252 verified experiences across 9 locations: Rishikesh (160 activities: 12km Rafting ₹600, 16km Rafting ₹1,000, Dronecraft 16km ₹1,590, 83m OG Bungee ₹4,300, 109m Splash Bungee ₹3,500, 117m Himalayan Bungee ₹4,600, 219m Maa Ganga Bungee ₹5,800, 800m Zipline ₹1,900, Ganga Aarti ₹500), Mussoorie (34: Paragliding ₹1,500–₹3,500, 60m Bungee ₹3,000), Jaipur (32: Heritage Tour ₹3,000, Jhalana Leopard Safari ₹1,500, Ranthambore ₹1,700–₹2,500, Hot Air Balloon ₹17,000), Tehri (12: Jet Ski ₹500, Silver Combo ₹1,600, Flyboard ₹3,500, Paragliding ₹4,000), Jim Corbett (147m Bungee ₹5,800), Goa (61m Bungee ₹3,250, Jumpin Heights 60m ₹4,500), Manali (65m Bungee ₹3,500), Mount Abu (Tandem Skydive ₹35,399), and Bir Billing (Coming Soon).',
  },
  {
    id: 'faq-weight',
    q: 'What are the strict weight and age limits for Bungee Jumping & Skydiving?',
    a: 'Jumpin Heights 83m OG Bungee requires 40–110 kg (12–55 yrs). Himalayan Bungee 117m & Jim Corbett 147m require 45–110 kg (14–65 yrs). Maa Ganga 219m requires 45–100 kg (12–55 yrs). Goa Indya Bungy 61m allows 35–110 kg, Manali 65m allows 35–120 kg, and Mount Abu Tandem Skydive allows ages 12+ up to 113 kg. Guests at 35–39 kg in Rishikesh are automatically offered the 113m Giant Swing (₹1,700) instead.',
  },
  {
    id: 'faq-booking-deposit',
    q: 'How do the 15-minute temporary holds, 10% booking deposit, and group discounts work?',
    a: 'Our AI Receptionist places a zero-payment 15-minute provisional hold backed by MongoDB so your group can coordinate weights and timings (explicitly marked unconfirmed until finalized). To confirm online, you pay 10% upfront and the remaining balance at the activity desk, with group discounts for 8+ people via WhatsApp (+91 85118 38237).',
  },
  {
    id: 'faq-medical',
    q: 'How are pregnancy, medical disclosures, and free cancellations handled?',
    a: 'Pregnancy, heart conditions, high BP, epilepsy, or spinal injuries are never auto-approved. The AI pauses the hold, escalates to the operator, and suggests gentle options like Triveni Ghat Ganga Aarti (₹500). Standard bookings get a 100% refund if cancelled 24+ hours before the slot.',
  },
  {
    id: 'faq-monsoon',
    q: 'What happens during weather disruptions, Tapovan pickups, or monsoon closure?',
    a: 'Free Tapovan office pickup & drop is included on major Rishikesh bungee jumps (Jumpin Heights, Himalayan Bungee, Splash Bungy & Maa Ganga 9 AM batch). Ganga rafting is MONSOON_CLOSED Jul–Sep; if high water shifts a Saturday batch, eligible groups are rescheduled automatically while Do-Not-Call guests get WhatsApp-only alerts.',
  },
];
