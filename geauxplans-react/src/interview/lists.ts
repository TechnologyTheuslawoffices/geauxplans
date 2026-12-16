/**
 * Fixed answer lists the interview offers (states, parishes, suffixes...) and
 * the input formatters. Question lists name these by key (see sources.ts).
 */

// Suffix options (from Knackly suffixes table)
export const SUFFIX_OPTIONS = [
  'Jr.',
  'Sr.',
  'II',
  'III',
  'Esq.',
  'M.D.',
  'O.D.',
  'Ph.D.',
];

// Relationship options for agent dropdown
export const RELATIONSHIP_OPTIONS = [
  'Self',
  'Spouse',
  'Son',
  'Daughter',
  'Step-Son',
  'Step-Daughter',
  'Son-in-Law',
  'Daughter-in-Law',
  'Grandson',
  'Granddaughter',
  'Brother',
  'Sister',
  'Brother-in-Law',
  'Sister-in-Law',
  'Father',
  'Mother',
  'Father-in-Law',
  'Mother-in-Law',
  'Uncle',
  'Aunt',
  'Nephew',
  'Niece',
  'Cousin',
  'Friend',
];

// Entity type options (from Knackly entitytypes table)
export const ENTITY_TYPE_OPTIONS = [
  { value: 'limited liability company', label: 'Limited Liability Company (LLC)' },
  { value: 'corporation', label: 'Corporation' },
  { value: 'limited partnership', label: 'Limited Partnership' },
  { value: 'general partnership', label: 'General Partnership' },
  { value: 'sole proprietorship', label: 'Sole Proprietorship' },
  { value: 'trust', label: 'Trust' },
];

// Entity role options for signer title (from Knackly entityroles table)
export const ENTITY_ROLE_OPTIONS = [
  'President',
  'CEO',
  'Secretary',
  'Member',
  'Manager',
  'Sole Proprietor',
  'Shareholder',
  'Partner',
  'Authorized Signatory',
  'Trustee',
  'Director',
  'Vice President',
  'Treasurer',
  'Trust Officer',
];

// US States (from Knackly states table)
export const US_STATES = [
  { value: 'Alabama', abbrev: 'AL' },
  { value: 'Alaska', abbrev: 'AK' },
  { value: 'Arizona', abbrev: 'AZ' },
  { value: 'Arkansas', abbrev: 'AR' },
  { value: 'California', abbrev: 'CA' },
  { value: 'Colorado', abbrev: 'CO' },
  { value: 'Connecticut', abbrev: 'CT' },
  { value: 'Delaware', abbrev: 'DE' },
  { value: 'District of Columbia', abbrev: 'DC' },
  { value: 'Florida', abbrev: 'FL' },
  { value: 'Georgia', abbrev: 'GA' },
  { value: 'Hawaii', abbrev: 'HI' },
  { value: 'Idaho', abbrev: 'ID' },
  { value: 'Illinois', abbrev: 'IL' },
  { value: 'Indiana', abbrev: 'IN' },
  { value: 'Iowa', abbrev: 'IA' },
  { value: 'Kansas', abbrev: 'KS' },
  { value: 'Kentucky', abbrev: 'KY' },
  { value: 'Louisiana', abbrev: 'LA' },
  { value: 'Maine', abbrev: 'ME' },
  { value: 'Maryland', abbrev: 'MD' },
  { value: 'Massachusetts', abbrev: 'MA' },
  { value: 'Michigan', abbrev: 'MI' },
  { value: 'Minnesota', abbrev: 'MN' },
  { value: 'Mississippi', abbrev: 'MS' },
  { value: 'Missouri', abbrev: 'MO' },
  { value: 'Montana', abbrev: 'MT' },
  { value: 'Nebraska', abbrev: 'NE' },
  { value: 'Nevada', abbrev: 'NV' },
  { value: 'New Hampshire', abbrev: 'NH' },
  { value: 'New Jersey', abbrev: 'NJ' },
  { value: 'New Mexico', abbrev: 'NM' },
  { value: 'New York', abbrev: 'NY' },
  { value: 'North Carolina', abbrev: 'NC' },
  { value: 'North Dakota', abbrev: 'ND' },
  { value: 'Ohio', abbrev: 'OH' },
  { value: 'Oklahoma', abbrev: 'OK' },
  { value: 'Oregon', abbrev: 'OR' },
  { value: 'Pennsylvania', abbrev: 'PA' },
  { value: 'Rhode Island', abbrev: 'RI' },
  { value: 'South Carolina', abbrev: 'SC' },
  { value: 'South Dakota', abbrev: 'SD' },
  { value: 'Tennessee', abbrev: 'TN' },
  { value: 'Texas', abbrev: 'TX' },
  { value: 'Utah', abbrev: 'UT' },
  { value: 'Vermont', abbrev: 'VT' },
  { value: 'Virginia', abbrev: 'VA' },
  { value: 'Washington', abbrev: 'WA' },
  { value: 'West Virginia', abbrev: 'WV' },
  { value: 'Wisconsin', abbrev: 'WI' },
  { value: 'Wyoming', abbrev: 'WY' },
];

// Louisiana Parishes (from Knackly parishes table)
export const LOUISIANA_PARISHES = [
  'Acadia', 'Allen', 'Ascension', 'Assumption', 'Avoyelles',
  'Beauregard', 'Bienville', 'Bossier',
  'Caddo', 'Calcasieu', 'Caldwell', 'Cameron', 'Catahoula', 'Claiborne', 'Concordia',
  'De Soto',
  'East Baton Rouge', 'East Carroll', 'East Feliciana', 'Evangeline',
  'Franklin',
  'Grant',
  'Iberia', 'Iberville',
  'Jackson', 'Jefferson', 'Jefferson Davis',
  'Lafayette', 'Lafourche', 'La Salle', 'Lincoln', 'Livingston',
  'Madison', 'Morehouse',
  'Natchitoches',
  'Orleans', 'Ouachita',
  'Plaquemines', 'Pointe Coupee',
  'Rapides', 'Red River', 'Richland',
  'Sabine', 'St. Bernard', 'St. Charles', 'St. Helena', 'St. James', 'St. John the Baptist',
  'St. Landry', 'St. Martin', 'St. Mary', 'St. Tammany',
  'Tangipahoa', 'Tensas', 'Terrebonne',
  'Union',
  'Vermilion', 'Vernon',
  'Washington', 'Webster', 'West Baton Rouge', 'West Carroll', 'West Feliciana', 'Winn',
];

// US Counties by state (common counties for major states)
export const US_COUNTIES: Record<string, string[]> = {
  'Alabama': ['Jefferson', 'Mobile', 'Madison', 'Montgomery', 'Shelby', 'Baldwin', 'Tuscaloosa', 'Lee', 'Morgan', 'Calhoun'],
  'Alaska': ['Anchorage', 'Fairbanks North Star', 'Matanuska-Susitna', 'Kenai Peninsula', 'Juneau'],
  'Arizona': ['Maricopa', 'Pima', 'Pinal', 'Yavapai', 'Yuma', 'Mohave', 'Coconino', 'Cochise', 'Navajo', 'Apache'],
  'Arkansas': ['Pulaski', 'Benton', 'Washington', 'Sebastian', 'Faulkner', 'Saline', 'Craighead', 'Garland', 'White', 'Lonoke'],
  'California': ['Los Angeles', 'San Diego', 'Orange', 'Riverside', 'San Bernardino', 'Santa Clara', 'Alameda', 'Sacramento', 'Contra Costa', 'Fresno'],
  'Colorado': ['Denver', 'El Paso', 'Arapahoe', 'Jefferson', 'Adams', 'Larimer', 'Douglas', 'Boulder', 'Weld', 'Pueblo'],
  'Connecticut': ['Fairfield', 'Hartford', 'New Haven', 'Litchfield', 'Middlesex', 'New London', 'Tolland', 'Windham'],
  'Delaware': ['New Castle', 'Sussex', 'Kent'],
  'Florida': ['Miami-Dade', 'Broward', 'Palm Beach', 'Hillsborough', 'Orange', 'Pinellas', 'Duval', 'Lee', 'Polk', 'Brevard'],
  'Georgia': ['Fulton', 'Gwinnett', 'Cobb', 'DeKalb', 'Chatham', 'Clayton', 'Cherokee', 'Forsyth', 'Henry', 'Richmond'],
  'Hawaii': ['Honolulu', 'Hawaii', 'Maui', 'Kauai'],
  'Idaho': ['Ada', 'Canyon', 'Kootenai', 'Bonneville', 'Bannock', 'Twin Falls', 'Bingham', 'Madison', 'Nez Perce', 'Elmore'],
  'Illinois': ['Cook', 'DuPage', 'Lake', 'Will', 'Kane', 'McHenry', 'Winnebago', 'Madison', 'St. Clair', 'Sangamon'],
  'Indiana': ['Marion', 'Lake', 'Allen', 'Hamilton', 'St. Joseph', 'Elkhart', 'Tippecanoe', 'Vanderburgh', 'Porter', 'Hendricks'],
  'Iowa': ['Polk', 'Linn', 'Scott', 'Johnson', 'Black Hawk', 'Woodbury', 'Dubuque', 'Story', 'Dallas', 'Pottawattamie'],
  'Kansas': ['Johnson', 'Sedgwick', 'Shawnee', 'Wyandotte', 'Douglas', 'Leavenworth', 'Riley', 'Butler', 'Reno', 'Saline'],
  'Kentucky': ['Jefferson', 'Fayette', 'Kenton', 'Boone', 'Warren', 'Hardin', 'Daviess', 'Campbell', 'Madison', 'Bullitt'],
  'Maine': ['Cumberland', 'York', 'Penobscot', 'Kennebec', 'Androscoggin', 'Aroostook', 'Oxford', 'Somerset', 'Hancock', 'Knox'],
  'Maryland': ['Montgomery', 'Prince George\'s', 'Baltimore', 'Anne Arundel', 'Howard', 'Baltimore City', 'Frederick', 'Harford', 'Carroll', 'Charles'],
  'Massachusetts': ['Middlesex', 'Worcester', 'Suffolk', 'Essex', 'Norfolk', 'Bristol', 'Plymouth', 'Hampden', 'Barnstable', 'Hampshire'],
  'Michigan': ['Wayne', 'Oakland', 'Macomb', 'Kent', 'Genesee', 'Washtenaw', 'Ingham', 'Ottawa', 'Kalamazoo', 'Livingston'],
  'Minnesota': ['Hennepin', 'Ramsey', 'Dakota', 'Anoka', 'Washington', 'Scott', 'Olmsted', 'St. Louis', 'Wright', 'Stearns'],
  'Mississippi': ['Hinds', 'Harrison', 'DeSoto', 'Rankin', 'Jackson', 'Madison', 'Lee', 'Forrest', 'Lauderdale', 'Jones'],
  'Missouri': ['St. Louis', 'Jackson', 'St. Charles', 'St. Louis City', 'Greene', 'Clay', 'Jefferson', 'Boone', 'Jasper', 'Cass'],
  'Montana': ['Yellowstone', 'Missoula', 'Gallatin', 'Flathead', 'Cascade', 'Lewis and Clark', 'Ravalli', 'Silver Bow', 'Lake', 'Lincoln'],
  'Nebraska': ['Douglas', 'Lancaster', 'Sarpy', 'Hall', 'Buffalo', 'Scotts Bluff', 'Lincoln', 'Dodge', 'Madison', 'Platte'],
  'Nevada': ['Clark', 'Washoe', 'Carson City', 'Douglas', 'Elko', 'Lyon', 'Nye', 'Churchill', 'Humboldt', 'White Pine'],
  'New Hampshire': ['Hillsborough', 'Rockingham', 'Merrimack', 'Strafford', 'Grafton', 'Cheshire', 'Belknap', 'Carroll', 'Sullivan', 'Coos'],
  'New Jersey': ['Bergen', 'Middlesex', 'Essex', 'Hudson', 'Monmouth', 'Ocean', 'Union', 'Passaic', 'Camden', 'Morris'],
  'New Mexico': ['Bernalillo', 'Doña Ana', 'Santa Fe', 'Sandoval', 'San Juan', 'McKinley', 'Lea', 'Chaves', 'Valencia', 'Otero'],
  'New York': ['Kings', 'Queens', 'New York', 'Suffolk', 'Bronx', 'Nassau', 'Westchester', 'Erie', 'Monroe', 'Richmond'],
  'North Carolina': ['Mecklenburg', 'Wake', 'Guilford', 'Forsyth', 'Cumberland', 'Durham', 'Buncombe', 'Gaston', 'New Hanover', 'Union'],
  'North Dakota': ['Cass', 'Burleigh', 'Grand Forks', 'Ward', 'Williams', 'Stark', 'Morton', 'Stutsman', 'Richland', 'Rolette'],
  'Ohio': ['Franklin', 'Cuyahoga', 'Hamilton', 'Summit', 'Montgomery', 'Lucas', 'Butler', 'Stark', 'Lorain', 'Warren'],
  'Oklahoma': ['Oklahoma', 'Tulsa', 'Cleveland', 'Canadian', 'Comanche', 'Rogers', 'Payne', 'Wagoner', 'Garfield', 'Pottawatomie'],
  'Oregon': ['Multnomah', 'Washington', 'Clackamas', 'Lane', 'Marion', 'Jackson', 'Deschutes', 'Linn', 'Douglas', 'Yamhill'],
  'Pennsylvania': ['Philadelphia', 'Allegheny', 'Montgomery', 'Bucks', 'Delaware', 'Lancaster', 'Chester', 'York', 'Berks', 'Lehigh'],
  'Rhode Island': ['Providence', 'Kent', 'Washington', 'Newport', 'Bristol'],
  'South Carolina': ['Greenville', 'Richland', 'Charleston', 'Horry', 'Spartanburg', 'Lexington', 'York', 'Berkeley', 'Anderson', 'Beaufort'],
  'South Dakota': ['Minnehaha', 'Pennington', 'Lincoln', 'Brown', 'Brookings', 'Codington', 'Meade', 'Lawrence', 'Davison', 'Yankton'],
  'Tennessee': ['Shelby', 'Davidson', 'Knox', 'Hamilton', 'Rutherford', 'Williamson', 'Sumner', 'Montgomery', 'Wilson', 'Sullivan'],
  'Texas': ['Harris', 'Dallas', 'Tarrant', 'Bexar', 'Travis', 'Collin', 'Denton', 'Hidalgo', 'Fort Bend', 'El Paso'],
  'Utah': ['Salt Lake', 'Utah', 'Davis', 'Weber', 'Washington', 'Cache', 'Tooele', 'Box Elder', 'Iron', 'Summit'],
  'Vermont': ['Chittenden', 'Rutland', 'Washington', 'Windsor', 'Windham', 'Franklin', 'Bennington', 'Addison', 'Caledonia', 'Orange'],
  'Virginia': ['Fairfax', 'Prince William', 'Virginia Beach', 'Loudoun', 'Chesterfield', 'Henrico', 'Norfolk', 'Chesapeake', 'Arlington', 'Newport News'],
  'Washington': ['King', 'Pierce', 'Snohomish', 'Spokane', 'Clark', 'Thurston', 'Kitsap', 'Yakima', 'Whatcom', 'Benton'],
  'West Virginia': ['Kanawha', 'Berkeley', 'Cabell', 'Wood', 'Monongalia', 'Raleigh', 'Putnam', 'Harrison', 'Marion', 'Mercer'],
  'Wisconsin': ['Milwaukee', 'Dane', 'Waukesha', 'Brown', 'Racine', 'Outagamie', 'Winnebago', 'Kenosha', 'Rock', 'Marathon'],
  'Wyoming': ['Laramie', 'Natrona', 'Campbell', 'Sweetwater', 'Fremont', 'Albany', 'Sheridan', 'Park', 'Teton', 'Uinta'],
};

// Get counties for a state (or parishes for Louisiana)
export const getCountiesForState = (state: string): string[] => {
  if (state === 'Louisiana') {
    return LOUISIANA_PARISHES;
  }
  return US_COUNTIES[state] || [];
};

// Format phone number as (XXX) XXX-XXXX
export const formatPhoneNumber = (value: string): string => {
  const digits = value.replace(/\D/g, '');
  if (digits.length === 0) return '';
  if (digits.length <= 3) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6, 10)}`;
};

// Handle phone input change
export const handlePhoneChange = (value: string): string => {
  const digits = value.replace(/\D/g, '');
  return formatPhoneNumber(digits.slice(0, 10));
};
