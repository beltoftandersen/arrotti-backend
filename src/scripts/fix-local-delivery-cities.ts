import { ExecArgs } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"

/**
 * Fix the Orlando Local Delivery geo zones by setting the correct USPS city
 * for each zip code (replacing the non-functional city: "*").
 *
 * Also creates duplicate geo zones for common city name variations
 * (e.g. "Saint Cloud" vs "St Cloud" vs "St. Cloud").
 */

// Map each zip to its USPS-preferred city name
const ZIP_CITY_MAP: Record<string, string> = {
  // ===== Orange =====
  // Orlando
  "32801": "Orlando", "32802": "Orlando", "32803": "Orlando", "32804": "Orlando",
  "32805": "Orlando", "32806": "Orlando", "32807": "Orlando", "32808": "Orlando",
  "32809": "Orlando", "32810": "Orlando", "32811": "Orlando", "32812": "Orlando",
  "32814": "Orlando", "32815": "Orlando", "32816": "Orlando", "32817": "Orlando",
  "32818": "Orlando", "32819": "Orlando", "32820": "Orlando", "32821": "Orlando",
  "32822": "Orlando", "32824": "Orlando", "32825": "Orlando", "32826": "Orlando",
  "32827": "Orlando", "32828": "Orlando", "32829": "Orlando", "32830": "Orlando",
  "32831": "Orlando", "32832": "Orlando", "32833": "Orlando", "32834": "Orlando",
  "32835": "Orlando", "32836": "Orlando", "32837": "Orlando", "32839": "Orlando",
  "32853": "Orlando", "32854": "Orlando", "32855": "Orlando", "32856": "Orlando",
  "32857": "Orlando", "32858": "Orlando", "32859": "Orlando", "32860": "Orlando",
  "32861": "Orlando", "32862": "Orlando", "32867": "Orlando", "32868": "Orlando",
  "32869": "Orlando", "32872": "Orlando", "32877": "Orlando", "32878": "Orlando",
  "32885": "Orlando", "32886": "Orlando", "32887": "Orlando", "32891": "Orlando",
  "32896": "Orlando", "32897": "Orlando", "32899": "Orlando",
  // Apopka / Plymouth / Zellwood / Tangerine / Christmas / Clarcona / Goldenrod / Gotha / Killarney / Oakland
  "32703": "Apopka", "32704": "Apopka", "32712": "Apopka",
  "32709": "Christmas", "32710": "Clarcona",
  "32733": "Goldenrod", "34734": "Gotha",
  "34740": "Killarney", "34760": "Oakland",
  "32768": "Plymouth", "32777": "Tangerine", "32798": "Zellwood",
  // Maitland / Winter Park (Orange portion)
  "32751": "Maitland", "32794": "Maitland",
  "32790": "Winter Park", "32793": "Winter Park",
  // Winter Garden / Windermere / Ocoee
  "34786": "Windermere", "34787": "Winter Garden", "34777": "Winter Garden", "34778": "Winter Garden",
  "34761": "Ocoee",

  // ===== Osceola =====
  // Kissimmee
  "34741": "Kissimmee", "34742": "Kissimmee", "34743": "Kissimmee",
  "34744": "Kissimmee", "34745": "Kissimmee", "34746": "Kissimmee",
  "34747": "Kissimmee", "34758": "Kissimmee", "34759": "Kissimmee",
  // Saint Cloud
  "34769": "Saint Cloud", "34770": "Saint Cloud", "34771": "Saint Cloud",
  "34772": "Saint Cloud", "34773": "Saint Cloud",
  // Intercession City / Kenansville
  "33848": "Intercession City", "34739": "Kenansville",

  // ===== Seminole =====
  "32701": "Altamonte Springs", "32714": "Altamonte Springs",
  "32715": "Altamonte Springs", "32716": "Altamonte Springs",
  "32707": "Casselberry", "32718": "Casselberry", "32730": "Casselberry",
  "32732": "Geneva",
  "32746": "Lake Mary", "32795": "Lake Mary",
  "32747": "Lake Monroe",
  "32750": "Longwood", "32752": "Longwood", "32779": "Longwood", "32791": "Longwood",
  "32745": "Mid Florida", "32799": "Mid Florida",
  "32765": "Oviedo", "32762": "Oviedo", "32766": "Oviedo",
  "32771": "Sanford", "32772": "Sanford", "32773": "Sanford", "32774": "Sanford",
  "32708": "Winter Springs", "32719": "Winter Springs",
  "32789": "Winter Park", "32792": "Winter Park",

  // ===== Lake =====
  "32702": "Altoona", "34705": "Astatula", "32102": "Astor",
  "32726": "Eustis", "32727": "Eustis", "32736": "Eustis",
  "34729": "Ferndale", "34731": "Fruitland Park",
  "32735": "Grand Island", "34736": "Groveland",
  "34737": "Howey In The Hills",
  "32158": "Lady Lake", "32159": "Lady Lake",
  "34748": "Leesburg", "34749": "Leesburg", "34788": "Leesburg", "34789": "Leesburg",
  "34753": "Mascotte", "34755": "Minneola", "34756": "Montverde",
  "32756": "Mount Dora", "32757": "Mount Dora",
  "34762": "Okahumpka", "32767": "Paisley",
  "32776": "Sorrento", "32778": "Tavares", "32784": "Umatilla",
  "34797": "Yalaha",
  // Clermont
  "34711": "Clermont", "34712": "Clermont", "34713": "Clermont",
  "34714": "Clermont", "34715": "Clermont",

  // ===== Polk (Davenport / Lakeland / Bartow / Winter Haven / Lake Wales) =====
  "33837": "Davenport", "33836": "Davenport", "33896": "Davenport", "33897": "Davenport",
  "33827": "Babson Park", "33838": "Dundee", "33843": "Frostproof",
  "33844": "Haines City", "33845": "Haines City",
  "33855": "Indian Lake Estates",
  "33851": "Lake Hamilton",
  "33853": "Lake Wales", "33859": "Lake Wales", "33898": "Lake Wales",
  "33854": "Lakeshore", "33858": "Loughman", "33856": "Nalcrest",
  "33867": "River Ranch", "33877": "Waverly",

  // ===== Volusia (Daytona / DeLand / NSB / Edgewater / DeBary / Deltona / Orange City) =====
  "32114": "Daytona Beach", "32115": "Daytona Beach", "32116": "Daytona Beach",
  "32117": "Daytona Beach", "32118": "Daytona Beach", "32119": "Daytona Beach",
  "32120": "Daytona Beach", "32121": "Daytona Beach", "32122": "Daytona Beach",
  "32123": "Daytona Beach", "32124": "Daytona Beach", "32125": "Daytona Beach",
  "32126": "Daytona Beach", "32198": "Daytona Beach",
  "32127": "Port Orange", "32128": "Port Orange", "32129": "Port Orange",
  "32143": "Port Orange",
  "32173": "Ormond Beach", "32174": "Ormond Beach",
  "32175": "Ormond Beach", "32176": "Ormond Beach",
  "32168": "New Smyrna Beach", "32169": "New Smyrna Beach", "32170": "New Smyrna Beach",
  "32132": "Edgewater", "32141": "Edgewater",
  "32706": "Cassadaga",
  "32713": "DeBary", "32753": "DeBary",
  "32725": "Deltona", "32728": "Deltona", "32738": "Deltona", "32739": "Deltona",
  "32744": "Lake Helen", "32764": "Osteen",
  "32759": "Oak Hill", "32763": "Orange City",
  "32180": "Pierson", "32190": "Seville",
  "32720": "DeLand", "32721": "DeLand", "32722": "DeLand", "32723": "DeLand", "32724": "DeLand",
  "32130": "De Leon Springs", "32105": "Barberville",

  // ===== Flagler =====
  "32135": "Palm Coast", "32137": "Palm Coast",
  "32142": "Palm Coast", "32164": "Palm Coast",
  "32136": "Flagler Beach",
  "32110": "Bunnell",

  // ===== Putnam =====
  "32131": "East Palatka", "32145": "Hastings", "32007": "Bostwick",
  "32112": "Crescent City", "32139": "Georgetown",
  "32640": "Hawthorne", "32147": "Hollister",
  "32148": "Interlachen", "32149": "Interlachen",
  "32157": "Lake Como",
  "32177": "Palatka", "32178": "Palatka",
  "32181": "Pomona Park", "32187": "San Mateo",
  "32189": "Satsuma", "32193": "Welaka",

  // ===== Marion (Ocala) =====
  "34470": "Ocala", "34471": "Ocala", "34472": "Ocala", "34473": "Ocala",
  "34474": "Ocala", "34475": "Ocala", "34476": "Ocala", "34477": "Ocala",
  "34478": "Ocala", "34479": "Ocala", "34480": "Ocala", "34481": "Ocala",
  "34482": "Ocala", "34483": "Ocala", "34484": "Ocala", "34489": "Ocala",
  "34488": "Silver Springs",
  "34491": "Summerfield", "34492": "Summerfield",
  "34420": "Belleview", "34421": "Belleview",
  "34430": "Dunnellon", "34431": "Dunnellon", "34432": "Dunnellon",
  "32111": "Candler", "32113": "Citra", "32617": "Citra",
  "32133": "Eastlake Weir",
  "32179": "Ocklawaha", "32183": "Ocklawaha",
  "32192": "Reddick", "32681": "Reddick", "32686": "Reddick",
  "32634": "Fairfield", "32663": "Orange Lake",
  "32664": "Orange Springs", "32182": "Orange Springs",
  "32134": "Fort Mc Coy", "32633": "Evinston", "32195": "Weirsdale",

  // ===== Hillsborough (Tampa) =====
  "33601": "Tampa", "33602": "Tampa", "33603": "Tampa", "33604": "Tampa",
  "33605": "Tampa", "33606": "Tampa", "33607": "Tampa", "33608": "Tampa",
  "33609": "Tampa", "33610": "Tampa", "33611": "Tampa", "33612": "Tampa",
  "33613": "Tampa", "33614": "Tampa", "33615": "Tampa", "33616": "Tampa",
  "33617": "Tampa", "33618": "Tampa", "33619": "Tampa", "33620": "Tampa",
  "33621": "Tampa", "33622": "Tampa", "33623": "Tampa", "33624": "Tampa",
  "33625": "Tampa", "33626": "Tampa", "33629": "Tampa", "33630": "Tampa",
  "33631": "Tampa", "33633": "Tampa", "33634": "Tampa", "33635": "Tampa",
  "33637": "Tampa", "33646": "Tampa", "33647": "Tampa", "33650": "Tampa",
  "33655": "Tampa", "33660": "Tampa", "33664": "Tampa", "33672": "Tampa",
  "33673": "Tampa", "33674": "Tampa", "33675": "Tampa", "33677": "Tampa",
  "33679": "Tampa", "33680": "Tampa", "33681": "Tampa", "33682": "Tampa",
  "33684": "Tampa", "33685": "Tampa", "33686": "Tampa", "33687": "Tampa",
  "33688": "Tampa", "33689": "Tampa", "33694": "Tampa",
  "33503": "Brandon", "33508": "Brandon", "33509": "Brandon",
  "33510": "Brandon", "33511": "Brandon",
  "33563": "Plant City", "33564": "Plant City", "33565": "Plant City",
  "33566": "Plant City", "33567": "Plant City",
  "33568": "Riverview", "33569": "Riverview",
  "33578": "Riverview", "33579": "Riverview",
  "33548": "Lutz", "33549": "Lutz", "33558": "Lutz", "33559": "Lutz",
  "33593": "Valrico", "33594": "Valrico", "33595": "Valrico", "33596": "Valrico",
  "33574": "Seffner", "33583": "Seffner", "33584": "Seffner", "33587": "Seffner",
  "33571": "Sun City Center", "33573": "Sun City Center",
  "33575": "Sun City", "33586": "Sun City",
  "33527": "Dover", "33530": "Durant", "33534": "Gibsonton",
  "33547": "Lithia", "33550": "Mango", "33556": "Odessa",
  "33570": "Ruskin", "33572": "Apollo Beach",
  "33592": "Thonotosassa", "33598": "Wimauma",

  // ===== Pasco =====
  "33523": "Dade City", "33525": "Dade City", "33526": "Dade City",
  "33524": "Crystal Springs", "33537": "Lacoochee",
  "33539": "Zephyrhills", "33540": "Zephyrhills",
  "33541": "Zephyrhills", "33542": "Zephyrhills",
  "33543": "Wesley Chapel", "33544": "Wesley Chapel", "33545": "Wesley Chapel",
  "33576": "San Antonio",
  "34637": "Land O Lakes", "34638": "Land O Lakes", "34639": "Land O Lakes",
  "34652": "New Port Richey", "34653": "New Port Richey", "34654": "New Port Richey",
  "34655": "New Port Richey", "34656": "New Port Richey",
  "34667": "Hudson", "34669": "Hudson", "34674": "Hudson",
  "34668": "Port Richey", "34673": "Port Richey",
  "34690": "Holiday", "34691": "Holiday", "34692": "Holiday",

  // ===== Hernando =====
  "34601": "Brooksville", "34602": "Brooksville", "34603": "Brooksville",
  "34604": "Brooksville", "34605": "Brooksville",
  "34613": "Brooksville", "34614": "Brooksville",
  "34606": "Spring Hill", "34607": "Spring Hill", "34608": "Spring Hill",
  "34609": "Spring Hill", "34610": "Spring Hill", "34611": "Spring Hill",
  "34636": "Istachatta",

  // ===== Citrus =====
  "34464": "Beverly Hills", "34465": "Beverly Hills",
  "34423": "Crystal River", "34428": "Crystal River", "34429": "Crystal River",
  "34433": "Dunnellon", "34434": "Dunnellon",
  "34436": "Floral City",
  "34441": "Hernando", "34442": "Hernando",
  "34445": "Holder",
  "34446": "Homosassa", "34448": "Homosassa", "34487": "Homosassa",
  "34447": "Homosassa Springs",
  "34450": "Inverness", "34451": "Inverness", "34452": "Inverness", "34453": "Inverness",
  "34460": "Lecanto", "34461": "Lecanto", "34661": "Lecanto",

  // ===== Pinellas =====
  // Saint Petersburg
  "33701": "Saint Petersburg", "33702": "Saint Petersburg", "33703": "Saint Petersburg",
  "33704": "Saint Petersburg", "33705": "Saint Petersburg", "33707": "Saint Petersburg",
  "33708": "Saint Petersburg", "33709": "Saint Petersburg", "33710": "Saint Petersburg",
  "33711": "Saint Petersburg", "33712": "Saint Petersburg", "33713": "Saint Petersburg",
  "33714": "Saint Petersburg", "33715": "Saint Petersburg", "33716": "Saint Petersburg",
  "33729": "Saint Petersburg", "33730": "Saint Petersburg", "33731": "Saint Petersburg",
  "33732": "Saint Petersburg", "33733": "Saint Petersburg", "33734": "Saint Petersburg",
  "33736": "Saint Petersburg", "33740": "Saint Petersburg", "33741": "Saint Petersburg",
  "33742": "Saint Petersburg", "33743": "Saint Petersburg", "33747": "Saint Petersburg",
  "33784": "Saint Petersburg",
  "33706": "Saint Pete Beach",
  "33738": "Madeira Beach", "33744": "Bay Pines",
  // Clearwater
  "33755": "Clearwater", "33756": "Clearwater", "33757": "Clearwater",
  "33758": "Clearwater", "33759": "Clearwater", "33760": "Clearwater",
  "33761": "Clearwater", "33762": "Clearwater", "33763": "Clearwater",
  "33764": "Clearwater", "33765": "Clearwater", "33766": "Clearwater",
  "33767": "Clearwater",
  // Largo / Seminole / Pinellas Park
  "33769": "Largo", "33770": "Largo", "33771": "Largo", "33773": "Largo",
  "33774": "Largo", "33778": "Largo", "33779": "Largo", "34680": "Largo",
  "33772": "Seminole", "33775": "Seminole", "33776": "Seminole", "33777": "Seminole",
  "33780": "Pinellas Park", "33781": "Pinellas Park", "33782": "Pinellas Park",
  // Beaches / North Pinellas
  "33785": "Indian Rocks Beach", "33786": "Belleair Beach",
  "34660": "Ozona", "34677": "Oldsmar",
  "34679": "Crystal Beach", "34681": "Crystal Beach",
  "34682": "Palm Harbor", "34683": "Palm Harbor",
  "34684": "Palm Harbor", "34685": "Palm Harbor",
  "34688": "Tarpon Springs", "34689": "Tarpon Springs",
  "34695": "Safety Harbor",
  "34697": "Dunedin", "34698": "Dunedin",

  // ===== Polk (Lakeland / Bartow / Winter Haven) =====
  "33801": "Lakeland", "33802": "Lakeland", "33803": "Lakeland", "33804": "Lakeland",
  "33805": "Lakeland", "33806": "Lakeland", "33807": "Lakeland", "33809": "Lakeland",
  "33810": "Lakeland", "33811": "Lakeland", "33812": "Lakeland", "33813": "Lakeland",
  "33815": "Lakeland",
  "33820": "Bartow", "33830": "Bartow", "33831": "Bartow", "33835": "Bartow",
  "33823": "Auburndale", "33834": "Bowling Green",
  "33839": "Eaton Park", "33840": "Eagle Lake", "33841": "Fort Meade",
  "33846": "Highland City", "33847": "Homeland", "33849": "Kathleen",
  "33850": "Lake Alfred", "33860": "Mulberry",
  "33863": "Nichols", "33865": "Nichols",
  "33868": "Polk City",
  "33880": "Winter Haven", "33881": "Winter Haven", "33882": "Winter Haven",
  "33883": "Winter Haven", "33884": "Winter Haven", "33885": "Winter Haven",
  "33888": "Winter Haven",

  // ===== Sumter =====
  "33597": "Webster",
  "33513": "Bushnell", "33514": "Center Hill", "33521": "Coleman",
  "33538": "Lake Panasoffkee", "33585": "Sumterville",
  "32162": "The Villages", "32163": "The Villages",
  "34785": "Wildwood",

  // ===== Manatee / Sarasota =====
  // Bradenton
  "34201": "Bradenton", "34202": "Bradenton", "34203": "Bradenton",
  "34204": "Bradenton", "34205": "Bradenton", "34206": "Bradenton",
  "34207": "Bradenton", "34208": "Bradenton", "34209": "Bradenton",
  "34210": "Bradenton", "34211": "Bradenton", "34212": "Bradenton",
  "34280": "Bradenton", "34281": "Bradenton", "34282": "Bradenton",
  "34215": "Cortez", "34216": "Anna Maria",
  "34217": "Bradenton Beach", "34218": "Holmes Beach",
  "34219": "Parrish", "34220": "Palmetto", "34221": "Palmetto",
  "34222": "Ellenton", "34228": "Longboat Key",
  "34250": "Terra Ceia", "34251": "Myakka City",
  "34260": "Manasota", "34264": "Oneco", "34270": "Tallevast",
  // Sarasota
  "34230": "Sarasota", "34231": "Sarasota", "34232": "Sarasota",
  "34233": "Sarasota", "34234": "Sarasota", "34235": "Sarasota",
  "34236": "Sarasota", "34237": "Sarasota", "34239": "Sarasota",
  "34240": "Sarasota", "34241": "Sarasota", "34242": "Sarasota",
  "34243": "Sarasota", "34249": "Sarasota",
  "34276": "Sarasota", "34277": "Sarasota",

  // ===== Duval (Jacksonville) =====
  "32099": "Jacksonville", "32201": "Jacksonville", "32202": "Jacksonville",
  "32203": "Jacksonville", "32204": "Jacksonville", "32205": "Jacksonville",
  "32206": "Jacksonville", "32207": "Jacksonville", "32208": "Jacksonville",
  "32209": "Jacksonville", "32210": "Jacksonville", "32211": "Jacksonville",
  "32212": "Jacksonville", "32214": "Jacksonville", "32216": "Jacksonville",
  "32217": "Jacksonville", "32218": "Jacksonville", "32219": "Jacksonville",
  "32220": "Jacksonville", "32221": "Jacksonville", "32222": "Jacksonville",
  "32223": "Jacksonville", "32224": "Jacksonville", "32225": "Jacksonville",
  "32226": "Jacksonville", "32227": "Jacksonville", "32228": "Jacksonville",
  "32229": "Jacksonville", "32231": "Jacksonville", "32232": "Jacksonville",
  "32235": "Jacksonville", "32236": "Jacksonville", "32238": "Jacksonville",
  "32239": "Jacksonville", "32241": "Jacksonville", "32244": "Jacksonville",
  "32245": "Jacksonville", "32246": "Jacksonville", "32247": "Jacksonville",
  "32254": "Jacksonville", "32255": "Jacksonville", "32256": "Jacksonville",
  "32257": "Jacksonville", "32258": "Jacksonville", "32260": "Jacksonville",
  "32277": "Jacksonville",
  "32233": "Atlantic Beach",
  "32234": "Maxville",
  "32240": "Jacksonville Beach", "32250": "Jacksonville Beach",
  "32266": "Neptune Beach",

  // ===== Clay / St. Johns / Nassau =====
  "32003": "Fleming Island", "32006": "Fleming Island",
  "32065": "Orange Park", "32067": "Orange Park", "32073": "Orange Park",
  "32030": "Doctors Inlet",
  "32050": "Middleburg", "32068": "Middleburg",
  "32043": "Green Cove Springs",
  "32079": "Penney Farms",
  "32009": "Bryceville", "32011": "Callahan",
  "32034": "Fernandina Beach", "32041": "Yulee", "32097": "Yulee",
  "32004": "Saint Augustine",
  "32080": "Saint Augustine", "32084": "Saint Augustine",
  "32085": "Saint Augustine", "32086": "Saint Augustine",
  "32092": "Saint Augustine", "32095": "Saint Augustine",
  "32033": "Elkton",
  "32081": "Ponte Vedra", "32082": "Ponte Vedra Beach",
  "32259": "Saint Johns",

  // ===== Brevard (Space Coast) =====
  "32920": "Cape Canaveral",
  "32922": "Cocoa", "32923": "Cocoa", "32924": "Cocoa",
  "32926": "Cocoa", "32927": "Cocoa",
  "32931": "Cocoa Beach", "32932": "Cocoa Beach",
  "32903": "Indialantic",
  "32901": "Melbourne", "32902": "Melbourne", "32904": "Melbourne",
  "32912": "Melbourne", "32919": "Melbourne",
  "32934": "Melbourne", "32935": "Melbourne", "32936": "Melbourne",
  "32940": "Melbourne", "32941": "Melbourne",
  "32952": "Merritt Island", "32953": "Merritt Island", "32954": "Merritt Island",
  "32754": "Mims",
  "32905": "Palm Bay", "32906": "Palm Bay", "32907": "Palm Bay", "32908": "Palm Bay",
  "32909": "Palm Bay", "32910": "Palm Bay", "32911": "Palm Bay",
  "32925": "Patrick AFB",
  "32955": "Rockledge", "32956": "Rockledge",
  "32937": "Satellite Beach",
  "32775": "Scottsmoor", "32959": "Sharpes",
  "32780": "Titusville", "32781": "Titusville", "32783": "Titusville", "32796": "Titusville",

  // ===== Highlands =====
  "33826": "Avon Park",

  // ===== Alachua =====
  "32654": "Island Grove", "32662": "Lochloosa",

  // ===== Levy =====
  "32668": "Morriston",
}

// City name variations to also accept (zip → additional city names)
const CITY_VARIATIONS: Record<string, string[]> = {
  "Saint Cloud": ["St Cloud", "St. Cloud"],
  "Altamonte Springs": ["Altamonte Spgs", "Altamonte"],
  "Winter Garden": ["Wtr Garden"],
  "Winter Park": ["Wtr Park"],
  "DeLand": ["De Land", "Deland"],
  "DeBary": ["De Bary", "Debary"],
  "De Leon Springs": ["Deleon Springs"],
  "Mount Dora": ["Mt Dora", "Mt. Dora"],
  "Howey In The Hills": ["Howey-In-The-Hills"],
  "Fort Mc Coy": ["Fort McCoy", "Ft McCoy", "Ft Mc Coy", "Fort Mccoy"],
  "Patrick AFB": ["Patrick Air Force Base", "Patrick Afb", "Cape Canaveral AFS"],
  "Cocoa Beach": ["Cocoa Bch"],
  "Satellite Beach": ["Satellite Bch"],
  "Merritt Island": ["Merritt Is"],
  "Saint Augustine": ["St Augustine", "St. Augustine"],
  "Saint Johns": ["St Johns", "St. Johns"],
  "Saint Petersburg": ["St Petersburg", "St. Petersburg", "St Pete"],
  "Saint Pete Beach": ["St Pete Beach", "St. Pete Beach", "St Pete Bch"],
  "Land O Lakes": ["Land O' Lakes", "Land O'Lakes"],
  "Daytona Beach": ["Daytona Bch"],
  "New Smyrna Beach": ["New Smyrna Bch", "N Smyrna Beach"],
  "Ormond Beach": ["Ormond Bch"],
  "Bradenton Beach": ["Bradenton Bch"],
  "Indian Rocks Beach": ["Indian Rocks Bch"],
  "Belleair Beach": ["Belleair Bch"],
  "Jacksonville Beach": ["Jacksonville Bch", "Jax Beach", "Jax Bch"],
  "Atlantic Beach": ["Atlantic Bch"],
  "Neptune Beach": ["Neptune Bch"],
  "Flagler Beach": ["Flagler Bch"],
  "Fernandina Beach": ["Fernandina Bch"],
  "Ponte Vedra Beach": ["Ponte Vedra Bch"],
  "New Port Richey": ["N Port Richey", "New Pt Richey"],
  "Port Richey": ["Pt Richey"],
}

export default async function fixLocalDeliveryCities({ container }: ExecArgs) {
  const fulfillmentModule = container.resolve(Modules.FULFILLMENT)

  const zones = await fulfillmentModule.listServiceZones(
    { name: "Orlando Local Delivery" },
    { relations: ["geo_zones"] }
  )

  if (!zones.length) {
    console.log("Orlando Local Delivery zone not found")
    return
  }

  const zone = zones[0]
  const existingGeoZones = (zone as any).geo_zones ?? []
  console.log(`Found zone: ${zone.id} with ${existingGeoZones.length} existing geo zones`)

  // Delete all existing geo zones
  for (const gz of existingGeoZones) {
    await fulfillmentModule.deleteGeoZones(gz.id)
  }
  console.log(`Deleted ${existingGeoZones.length} old geo zones`)

  // Build new geo zones: primary city + variations
  const geoZones: Array<{
    type: "zip"
    country_code: string
    province_code: string
    city: string
    postal_expression: string
  }> = []

  for (const [zip, city] of Object.entries(ZIP_CITY_MAP)) {
    // Collect every spelling we need to accept: primary + any listed variations.
    const names = new Set<string>([city, ...(CITY_VARIATIONS[city] ?? [])])

    // Medusa's geo-zone match is case-sensitive on city, so expand each name
    // into its lower and upper forms as well. Prevents customers who type
    // "orlando" or "ORLANDO" from silently losing Free Local Delivery.
    const expanded = new Set<string>()
    for (const n of names) {
      expanded.add(n)
      expanded.add(n.toLowerCase())
      expanded.add(n.toUpperCase())
    }

    for (const name of expanded) {
      geoZones.push({
        type: "zip",
        country_code: "us",
        province_code: "FL",
        city: name,
        postal_expression: zip,
      })
    }
  }

  // Create all geo zones
  await fulfillmentModule.createGeoZones(
    geoZones.map((gz) => ({
      ...gz,
      service_zone_id: zone.id,
    })) as any
  )

  // Summary
  const cityCount: Record<string, number> = {}
  for (const gz of geoZones) {
    cityCount[gz.city] = (cityCount[gz.city] || 0) + 1
  }
  console.log(`\nCreated ${geoZones.length} geo zones:`)
  for (const [city, count] of Object.entries(cityCount).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${city}: ${count} zips`)
  }
  console.log(`\nDone!`)
}
