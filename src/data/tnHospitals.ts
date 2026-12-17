import { CapabilitySource, CapabilityTag } from "@/types/incident";

export interface CuratedHospitalSeed {
  id: string;
  name: string;
  shortName: string;
  district: string;
  zone: string;
  searchTerms: string[];
  capabilities: CapabilityTag[];
  capability_source: CapabilitySource;
  capability_verified: true;
  icu_beds_available?: number;
  specialists_on_call?: string[];
  phone?: string;
}

export const DISTRICT_CENTERS: Record<string, [number, number]> = {
  Chennai: [13.0827, 80.2707],
  Chengalpattu: [12.6921, 79.9756],
  Kancheepuram: [12.8342, 79.7036],
  Thiruvallur: [13.1438, 79.9089],
  Vellore: [12.9165, 79.1325],
  Ranipet: [12.9275, 79.333],
  Tirupattur: [12.4966, 78.5678],
  Tiruvannamalai: [12.2253, 79.0747],
  Villupuram: [11.9401, 79.4861],
  Kallakurichi: [11.7404, 78.9597],
  Cuddalore: [11.748, 79.7714],
  Salem: [11.6643, 78.146],
  Dharmapuri: [12.1211, 78.1582],
  Krishnagiri: [12.5186, 78.2137],
  Namakkal: [11.2189, 78.1674],
  Coimbatore: [11.0168, 76.9558],
  Tiruppur: [11.1085, 77.3411],
  Erode: [11.341, 77.7172],
  Nilgiris: [11.4102, 76.695],
  Tiruchirappalli: [10.7905, 78.7047],
  Thanjavur: [10.787, 79.1378],
  Karur: [10.9601, 78.0766],
  Pudukkottai: [10.3833, 78.8001],
  Thiruvarur: [10.7725, 79.6368],
  Nagapattinam: [10.7672, 79.8449],
  Perambalur: [11.2342, 78.8807],
  Ariyalur: [11.14, 79.0786],
  Madurai: [9.9252, 78.1198],
  Dindigul: [10.3624, 77.9695],
  Theni: [10.0104, 77.4768],
  Sivagangai: [9.8433, 78.4809],
  Ramanathapuram: [9.3639, 78.8395],
  Virudhunagar: [9.568, 77.9624],
  Tirunelveli: [8.7139, 77.7567],
  Thoothukudi: [8.7642, 78.1348],
  Tenkasi: [8.959, 77.3152],
  Kanyakumari: [8.1833, 77.4119],
};

const TAEI_L1_FULL: CapabilityTag[] = [
  "trauma_l1",
  "neurosurgery",
  "ct_24x7",
  "icu",
  "blood_bank",
  "emergency_ot",
  "orthopaedics",
  "spine",
  "cardiology",
  "burns",
  "pediatrics_picu",
  "general_er",
];

const TAEI_GMC_CAPS: CapabilityTag[] = [
  "trauma_l1",
  "neurosurgery",
  "ct_24x7",
  "icu",
  "blood_bank",
  "emergency_ot",
  "orthopaedics",
  "spine",
  "general_er",
];

const TAEI_DHQ_CAPS: CapabilityTag[] = [
  "icu",
  "ct_24x7",
  "blood_bank",
  "emergency_ot",
  "orthopaedics",
  "general_er",
];

const TAEI_TALUK_CAPS: CapabilityTag[] = [
  "orthopaedics",
  "general_er",
];

const TERTIARY_PRIVATE_CAPS: CapabilityTag[] = [
  "trauma_l1",
  "neurosurgery",
  "ct_24x7",
  "icu",
  "blood_bank",
  "emergency_ot",
  "orthopaedics",
  "spine",
  "cardiology",
  "pediatrics_picu",
  "general_er",
];

const SUBURBAN_TRAUMA_CAPS: CapabilityTag[] = [
  "trauma_l1",
  "ct_24x7",
  "icu",
  "blood_bank",
  "emergency_ot",
  "orthopaedics",
  "general_er",
];

function seed(
  id: string,
  name: string,
  shortName: string,
  district: string,
  zone: string,
  searchTerms: string[],
  capabilities: CapabilityTag[],
  capability_source: CapabilitySource = "verified_taei"
): CuratedHospitalSeed {
  return {
    id,
    name,
    shortName,
    district,
    zone,
    searchTerms,
    capabilities,
    capability_source,
    capability_verified: true,
    icu_beds_available: capabilities.includes("icu") ? 6 : 0,
    specialists_on_call: capabilities.includes("neurosurgery")
      ? ["Trauma Surgeon", "Neurosurgeon", "Intensivist"]
      : capabilities.includes("icu")
      ? ["Emergency Physician", "Orthopaedic Surgeon"]
      : ["Duty Medical Officer"],
  };
}

export const TN_HOSPITAL_SEEDS: CuratedHospitalSeed[] = [
  // ================= ZONE 1: CHENNAI / CHENGALPATTU / KANCHEEPURAM / THIRUVALLUR =================
  seed("rgggh-chennai", "Rajiv Gandhi Government General Hospital", "RGGGH Chennai", "Chennai", "North-Chennai", ["Rajiv Gandhi Government General Hospital", "Madras Medical College"], TAEI_L1_FULL, "verified_taei"),
  seed("stanley-chennai", "Government Stanley Medical College Hospital", "Stanley Medical College", "Chennai", "North-Chennai", ["Stanley Medical College", "Stanley Hospital"], TAEI_L1_FULL, "verified_taei"),
  seed("kilpauk-chennai", "Government Kilpauk Medical College Hospital", "Kilpauk Medical College", "Chennai", "North-Chennai", ["Kilpauk Medical College"], TAEI_L1_FULL, "verified_taei"),
  seed("omandarur-chennai", "Government Omandurar Medical College Hospital", "Omandurar GMC", "Chennai", "North-Chennai", ["Omandurar", "Tamil Nadu Government Multi Super Speciality"], TAEI_L1_FULL, "verified_taei"),
  seed("royapettah-chennai", "Government Royapettah Hospital", "Royapettah GH", "Chennai", "North-Chennai", ["Government Royapettah Hospital", "Royapettah Hospital"], TAEI_GMC_CAPS, "verified_taei"),
  seed("sri-ramachandra-porur", "Sri Ramachandra Medical Centre Porur", "SRMC Porur", "Chennai", "North-Chennai", ["Sri Ramachandra Medical", "Sri Ramachandra Hospital"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("miot-chennai", "MIOT International Hospital", "MIOT International", "Chennai", "North-Chennai", ["MIOT International", "MIOT Hospital"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("apollo-greams-chennai", "Apollo Hospitals Greams Road", "Apollo Greams Road", "Chennai", "North-Chennai", ["Apollo Hospital Greams", "Apollo Hospitals"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("apollo-omr", "Apollo Speciality Hospitals OMR Perungudi", "Apollo OMR", "Chennai", "North-Chennai", ["Apollo Speciality Hospital OMR", "Apollo Hospital OMR", "Apollo Perungudi"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("gleneagles-perumbakkam", "Gleneagles HealthCity Perumbakkam", "Gleneagles Perumbakkam", "Chennai", "North-Chennai", ["Gleneagles Global", "Global Health City Perumbakkam"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("kauvery-chennai", "Kauvery Hospital Alwarpet Chennai", "Kauvery Chennai", "Chennai", "North-Chennai", ["Kauvery Hospital Alwarpet", "Kauvery Hospital"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("vijaya-vadapalani", "Vijaya Hospital Vadapalani", "Vijaya Vadapalani", "Chennai", "North-Chennai", ["Vijaya Hospital Vadapalani", "Vijaya Health Centre"], SUBURBAN_TRAUMA_CAPS, "verified_registry"),

  // Chengalpattu / GST Road / OMR / ECR Highway Corridor
  seed("chengalpattu-gmc", "Chengalpattu Government Medical College Hospital", "Chengalpattu Govt MC", "Chengalpattu", "North-Chennai", ["Chengalpattu Medical College", "Chengalpattu Government Hospital"], TAEI_GMC_CAPS, "verified_taei"),
  seed("srm-kattankulathur", "SRM Medical College Hospital and Research Centre Kattankulathur", "SRM Medical College", "Chengalpattu", "North-Chennai", ["SRM Medical College", "SRM General Hospital", "SRM Hospital Kattankulathur"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("tagore-rathinamangalam", "Tagore Medical College Hospital Rathinamangalam", "Tagore Medical College", "Chengalpattu", "North-Chennai", ["Tagore Medical College", "Tagore Hospital"], SUBURBAN_TRAUMA_CAPS, "verified_registry"),
  seed("chettinad-kelambakkam", "Chettinad Hospital and Research Institute Kelambakkam", "Chettinad Health City", "Chengalpattu", "North-Chennai", ["Chettinad Hospital", "Chettinad Health City"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("karpaga-madurantakam", "Karpaga Vinayaga Institute of Medical Sciences Madurantakam", "Karpaga Vinayaga MC", "Chengalpattu", "North-Chennai", ["Karpaga Vinayaga", "KIMS Madurantakam"], SUBURBAN_TRAUMA_CAPS, "verified_registry"),
  seed("hindu-mission-tambaram", "Hindu Mission Hospital Tambaram", "Hindu Mission Tambaram", "Chengalpattu", "North-Chennai", ["Hindu Mission Hospital"], SUBURBAN_TRAUMA_CAPS, "verified_registry"),
  seed("deepam-tambaram", "Deepam Hospital Tambaram", "Deepam Tambaram", "Chengalpattu", "North-Chennai", ["Deepam Hospital Tambaram", "Deepam Hospital"], SUBURBAN_TRAUMA_CAPS, "verified_registry"),
  seed("sree-balaji-chromepet", "Sree Balaji Medical College and Hospital Chromepet", "Sree Balaji MC", "Chengalpattu", "North-Chennai", ["Sree Balaji Medical College"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("rela-chromepet", "Dr. Rela Institute & Medical Centre Chromepet", "Rela Hospital", "Chengalpattu", "North-Chennai", ["Rela Institute", "Rela Hospital Chromepet"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("parvathy-chromepet", "Parvathy Hospital Chromepet", "Parvathy Hospital", "Chengalpattu", "North-Chennai", ["Parvathy Hospital Chromepet", "Parvathy Ortho"], SUBURBAN_TRAUMA_CAPS, "verified_registry"),
  seed("gh-tambaram", "Government Hospital Tambaram", "Tambaram GH", "Chengalpattu", "North-Chennai", ["Government Hospital Tambaram", "Tambaram Taluk Hospital"], TAEI_TALUK_CAPS, "verified_taei"),
  seed("gh-madurantakam", "Government Hospital Madurantakam", "Madurantakam GH", "Chengalpattu", "North-Chennai", ["Government Hospital Madurantakam"], TAEI_TALUK_CAPS, "verified_taei"),

  // Kancheepuram / Thiruvallur
  seed("dhq-kancheepuram", "Government Headquarters Hospital Kancheepuram", "Kancheepuram DHQ", "Kancheepuram", "North-Chennai", ["Kancheepuram Government Hospital", "District Headquarters Hospital Kancheepuram"], TAEI_DHQ_CAPS, "verified_taei"),
  seed("meenakshi-kancheepuram", "Meenakshi Medical College Hospital Kancheepuram", "Meenakshi MC", "Kancheepuram", "North-Chennai", ["Meenakshi Medical College"], SUBURBAN_TRAUMA_CAPS, "verified_registry"),
  seed("saveetha-thandalam", "Saveetha Medical College Hospital Thandalam", "Saveetha Medical College", "Kancheepuram", "North-Chennai", ["Saveetha Medical College", "Saveetha Hospital"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("gh-sriperumbudur", "Government Hospital Sriperumbudur", "Sriperumbudur GH", "Kancheepuram", "North-Chennai", ["Government Hospital Sriperumbudur", "Sriperumbudur GH"], TAEI_TALUK_CAPS, "verified_taei"),
  seed("gmc-thiruvallur", "Government Thiruvallur Medical College Hospital", "Thiruvallur GMC", "Thiruvallur", "North-Chennai", ["Tiruvallur Government Hospital", "Thiruvallur Medical College"], TAEI_GMC_CAPS, "verified_taei"),
  seed("gh-ponneri", "Government Hospital Ponneri", "Ponneri GH", "Thiruvallur", "North-Chennai", ["Government Hospital Ponneri"], TAEI_TALUK_CAPS, "verified_taei"),
  seed("acs-velappanchavadi", "ACS Medical College and Hospital", "ACS Medical College", "Thiruvallur", "North-Chennai", ["ACS Medical College"], SUBURBAN_TRAUMA_CAPS, "verified_registry"),

  // ================= ZONE 2: VELLORE / RANIPET / TIRUPATTUR / TIRUVANNAMALAI =================
  seed("cmc-vellore", "Christian Medical College Vellore", "CMC Vellore", "Vellore", "North-Vellore", ["Christian Medical College Vellore", "CMC Hospital"], TAEI_L1_FULL, "verified_registry"),
  seed("gvmc-vellore", "Government Vellore Medical College Adukkamparai", "Govt Vellore MC", "Vellore", "North-Vellore", ["Vellore Medical College", "Adukkamparai"], TAEI_GMC_CAPS, "verified_taei"),
  seed("naruvi-vellore", "Naruvi Hospitals Vellore", "Naruvi Vellore", "Vellore", "North-Vellore", ["Naruvi Hospital"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("scudder-ranipet", "Scudder Memorial Hospital Ranipet", "Scudder Ranipet", "Ranipet", "North-Vellore", ["Scudder Memorial Hospital", "Ranipet Hospital"], SUBURBAN_TRAUMA_CAPS, "verified_registry"),
  seed("gh-walajapet", "Government Headquarters Hospital Walajapet", "Walajapet DHQ", "Ranipet", "North-Vellore", ["Walajapet Government Hospital", "Walajah Hospital"], TAEI_DHQ_CAPS, "verified_taei"),
  seed("gh-tirupattur", "Government Headquarters Hospital Tirupattur", "Tirupattur DHQ", "Tirupattur", "North-Vellore", ["Government Hospital Tirupattur", "Tirupattur GH"], TAEI_DHQ_CAPS, "verified_taei"),
  seed("gtmc-tiruvannamalai", "Government Tiruvannamalai Medical College Hospital", "Govt Tiruvannamalai MC", "Tiruvannamalai", "North-Vellore", ["Tiruvannamalai Medical College", "Tiruvannamalai Government Hospital"], TAEI_GMC_CAPS, "verified_taei"),

  // ================= ZONE 3: VILLUPURAM / CUDDALORE / KALLAKURICHI =================
  seed("gvmc-villupuram", "Government Villupuram Medical College Mundiyampakkam", "Govt Villupuram MC", "Villupuram", "Central-East", ["Villupuram Medical College", "Mundiyampakkam"], TAEI_GMC_CAPS, "verified_taei"),
  seed("gh-tindivanam", "Government Hospital Tindivanam", "Tindivanam GH", "Villupuram", "Central-East", ["Government Hospital Tindivanam", "Tindivanam GH"], TAEI_TALUK_CAPS, "verified_taei"),
  seed("gcmc-cuddalore", "Government Cuddalore Medical College (RMMCH Chidambaram)", "Govt Cuddalore MC", "Cuddalore", "Central-East", ["Rajah Muthiah Medical College", "Cuddalore Medical College"], TAEI_GMC_CAPS, "verified_taei"),
  seed("dhq-cuddalore", "Government Headquarters Hospital Cuddalore", "Cuddalore DHQ", "Cuddalore", "Central-East", ["Government Headquarters Hospital Cuddalore", "Cuddalore Government Hospital"], TAEI_DHQ_CAPS, "verified_taei"),
  seed("gkmc-kallakurichi", "Government Kallakurichi Medical College Hospital", "Kallakurichi GMC", "Kallakurichi", "Central-East", ["Kallakurichi Medical College", "Kallakurichi Government Hospital"], TAEI_GMC_CAPS, "verified_taei"),

  // ================= ZONE 4: SALEM / DHARMAPURI / KRISHNAGIRI / NAMAKKAL =================
  seed("gmkmc-salem", "Government Mohan Kumaramangalam Medical College Salem", "GMKMC Salem", "Salem", "West-Salem", ["Mohan Kumaramangalam", "Salem Government Hospital"], TAEI_L1_FULL, "verified_taei"),
  seed("manipal-salem", "Manipal Hospital Salem", "Manipal Salem", "Salem", "West-Salem", ["Manipal Hospital Salem"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("kauvery-salem", "Kauvery Hospital Salem", "Kauvery Salem", "Salem", "West-Salem", ["Kauvery Hospital Salem"], SUBURBAN_TRAUMA_CAPS, "verified_registry"),
  seed("gh-mettur", "Government Hospital Mettur", "Mettur GH", "Salem", "West-Salem", ["Government Hospital Mettur", "Mettur Dam Hospital"], TAEI_TALUK_CAPS, "verified_taei"),
  seed("gdmc-dharmapuri", "Government Dharmapuri Medical College Hospital", "Govt Dharmapuri MC", "Dharmapuri", "West-Salem", ["Dharmapuri Medical College", "Dharmapuri Government Hospital"], TAEI_GMC_CAPS, "verified_taei"),
  seed("gkmc-krishnagiri", "Government Krishnagiri Medical College Hospital", "Govt Krishnagiri MC", "Krishnagiri", "West-Salem", ["Krishnagiri Medical College", "Krishnagiri Government Hospital"], TAEI_GMC_CAPS, "verified_taei"),
  seed("gh-hosur", "Government Hospital Hosur", "Hosur GH", "Krishnagiri", "West-Salem", ["Government Hospital Hosur", "Hosur GH"], TAEI_DHQ_CAPS, "verified_taei"),
  seed("kauvery-hosur", "Kauvery Hospital Hosur", "Kauvery Hosur", "Krishnagiri", "West-Salem", ["Kauvery Hospital Hosur"], SUBURBAN_TRAUMA_CAPS, "verified_registry"),
  seed("gnmc-namakkal", "Government Namakkal Medical College Hospital", "Namakkal GMC", "Namakkal", "West-Salem", ["Namakkal Medical College", "Namakkal Government Hospital"], TAEI_GMC_CAPS, "verified_taei"),

  // ================= ZONE 5: COIMBATORE / TIRUPPUR / ERODE / NILGIRIS =================
  seed("cmch-coimbatore", "Coimbatore Medical College Hospital", "CMCH Coimbatore", "Coimbatore", "West-Coimbatore", ["Coimbatore Medical College Hospital"], TAEI_L1_FULL, "verified_taei"),
  seed("kmch-coimbatore", "Kovai Medical Center and Hospital (KMCH)", "KMCH Coimbatore", "Coimbatore", "West-Coimbatore", ["Kovai Medical Center", "KMCH"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("psg-coimbatore", "PSG Hospitals Coimbatore", "PSG Hospitals", "Coimbatore", "West-Coimbatore", ["PSG Hospital", "PSG Hospitals"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("ganga-coimbatore", "Ganga Hospital Coimbatore", "Ganga Hospital", "Coimbatore", "West-Coimbatore", ["Ganga Hospital Coimbatore", "Ganga Medical Centre"], ["trauma_l1", "orthopaedics", "spine", "burns", "icu", "emergency_ot", "ct_24x7", "blood_bank", "general_er"], "verified_registry"),
  seed("kg-coimbatore", "KG Hospital Coimbatore", "KG Hospital", "Coimbatore", "West-Coimbatore", ["KG Hospital Coimbatore", "KG Hospital"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("gh-pollachi", "Government Hospital Pollachi", "Pollachi GH", "Coimbatore", "West-Coimbatore", ["Government Hospital Pollachi", "Pollachi GH"], TAEI_DHQ_CAPS, "verified_taei"),
  seed("gemc-erode", "Government Erode Medical College Perundurai", "Govt Erode MC", "Erode", "West-Coimbatore", ["Erode Medical College", "IRT Perundurai"], TAEI_GMC_CAPS, "verified_taei"),
  seed("dhq-erode", "Government Headquarters Hospital Erode", "Erode DHQ", "Erode", "West-Coimbatore", ["Erode Government Hospital", "Headquarters Hospital Erode"], TAEI_DHQ_CAPS, "verified_taei"),
  seed("gtmc-tiruppur", "Government Tiruppur Medical College Hospital", "Govt Tiruppur MC", "Tiruppur", "West-Coimbatore", ["Tiruppur Medical College", "Tiruppur Government Hospital"], TAEI_GMC_CAPS, "verified_taei"),
  seed("gmc-nilgiris", "Government Medical College Hospital Ooty", "Ooty GMC", "Nilgiris", "West-Coimbatore", ["Government Headquarters Hospital Ooty", "Udhagamandalam Medical College", "Ooty Government Hospital"], TAEI_GMC_CAPS, "verified_taei"),

  // ================= ZONE 6: TRICHY / THANJAVUR / KARUR / PUDUKKOTTAI / DELTA =================
  seed("mgmgh-trichy", "Mahatma Gandhi Memorial Government Hospital Trichy", "MGMGH Trichy", "Tiruchirappalli", "Central-Delta", ["Mahatma Gandhi Memorial Government Hospital", "MGMGH Trichy"], TAEI_L1_FULL, "verified_taei"),
  seed("kauvery-trichy", "Kauvery Hospital Trichy", "Kauvery Trichy", "Tiruchirappalli", "Central-Delta", ["Kauvery Hospital Trichy", "Kauvery Hospital Cantonment"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("apollo-trichy", "Apollo Speciality Hospitals Trichy", "Apollo Trichy", "Tiruchirappalli", "Central-Delta", ["Apollo Speciality Hospital Trichy", "Apollo Trichy"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("tmch-thanjavur", "Thanjavur Medical College Hospital", "Thanjavur MC", "Thanjavur", "Central-Delta", ["Thanjavur Medical College"], TAEI_L1_FULL, "verified_taei"),
  seed("dhq-kumbakonam", "Government District Headquarters Hospital Kumbakonam", "Kumbakonam DHQ", "Thanjavur", "Central-Delta", ["Government Hospital Kumbakonam", "Kumbakonam GH"], TAEI_DHQ_CAPS, "verified_taei"),
  seed("gkmc-karur", "Government Karur Medical College Hospital", "Govt Karur MC", "Karur", "Central-Delta", ["Karur Medical College", "Karur Government Hospital"], TAEI_GMC_CAPS, "verified_taei"),
  seed("gpmc-pudukkottai", "Government Pudukkottai Medical College Hospital", "Govt Pudukkottai MC", "Pudukkottai", "Central-Delta", ["Pudukkottai Medical College", "Pudukkottai Government Hospital"], TAEI_GMC_CAPS, "verified_taei"),
  seed("gtmc-thiruvarur", "Government Thiruvarur Medical College Hospital", "Govt Thiruvarur MC", "Thiruvarur", "Central-Delta", ["Thiruvarur Medical College", "Tiruvarur Medical College"], TAEI_GMC_CAPS, "verified_taei"),
  seed("gnmc-nagapattinam", "Government Nagapattinam Medical College Hospital", "Nagapattinam GMC", "Nagapattinam", "Central-Delta", ["Nagapattinam Medical College", "Nagapattinam Government Hospital"], TAEI_GMC_CAPS, "verified_taei"),
  seed("dhq-perambalur", "Government Headquarters Hospital Perambalur", "Perambalur DHQ", "Perambalur", "Central-Delta", ["Perambalur Government Hospital", "Dhanalakshmi Srinivasan Medical College"], TAEI_DHQ_CAPS, "verified_taei"),
  seed("gmc-ariyalur", "Government Ariyalur Medical College Hospital", "Ariyalur GMC", "Ariyalur", "Central-Delta", ["Ariyalur Medical College", "Ariyalur Government Hospital"], TAEI_GMC_CAPS, "verified_taei"),

  // ================= ZONE 7: MADURAI / DINDIGUL / THENI / SIVAGANGAI / RAMNAD / VIRUDHUNAGAR =================
  seed("grh-madurai", "Government Rajaji Hospital Madurai", "Govt Rajaji Madurai", "Madurai", "South-Madurai", ["Government Rajaji Hospital", "Madurai Medical College"], TAEI_L1_FULL, "verified_taei"),
  seed("meenakshi-madurai", "Meenakshi Mission Hospital & Research Centre Madurai", "Meenakshi Mission", "Madurai", "South-Madurai", ["Meenakshi Mission Hospital"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("apollo-madurai", "Apollo Speciality Hospitals Madurai", "Apollo Madurai", "Madurai", "South-Madurai", ["Apollo Speciality Hospital Madurai", "Apollo Madurai"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("velammal-madurai", "Velammal Medical College Hospital Madurai", "Velammal MC", "Madurai", "South-Madurai", ["Velammal Medical College", "Velammal Hospital"], TERTIARY_PRIVATE_CAPS, "verified_registry"),
  seed("gh-usilampatti", "Government Hospital Usilampatti", "Usilampatti GH", "Madurai", "South-Madurai", ["Government Hospital Usilampatti", "Usilampatti GH"], TAEI_TALUK_CAPS, "verified_taei"),
  seed("gtmc-theni", "Government Theni Medical College Hospital", "Govt Theni MC", "Theni", "South-Madurai", ["Theni Medical College", "Government Theni"], TAEI_GMC_CAPS, "verified_taei"),
  seed("gsmc-sivagangai", "Government Sivagangai Medical College Hospital", "Govt Sivagangai MC", "Sivagangai", "South-Madurai", ["Sivagangai Medical College", "Sivaganga Medical College"], TAEI_GMC_CAPS, "verified_taei"),
  seed("dhq-karaikudi", "Government District Headquarters Hospital Karaikudi", "Karaikudi DHQ", "Sivagangai", "South-Madurai", ["Government Hospital Karaikudi", "Karaikudi GH"], TAEI_DHQ_CAPS, "verified_taei"),
  seed("gdmc-dindigul", "Government Dindigul Medical College Hospital", "Govt Dindigul MC", "Dindigul", "South-Madurai", ["Dindigul Medical College", "Dindigul Government Hospital"], TAEI_GMC_CAPS, "verified_taei"),
  seed("grmc-ramanathapuram", "Government Ramanathapuram Medical College Hospital", "Ramanathapuram GMC", "Ramanathapuram", "South-Madurai", ["Ramanathapuram Medical College", "Ramanathapuram Government Hospital"], TAEI_GMC_CAPS, "verified_taei"),
  seed("gvmc-virudhunagar", "Government Virudhunagar Medical College Hospital", "Virudhunagar GMC", "Virudhunagar", "South-Madurai", ["Virudhunagar Medical College", "Virudhunagar Government Hospital"], TAEI_GMC_CAPS, "verified_taei"),

  // ================= ZONE 8: TIRUNELVELI / THOOTHUKUDI / TENKASI / KANYAKUMARI =================
  seed("tvmch-tirunelveli", "Tirunelveli Medical College Hospital", "Tirunelveli MC", "Tirunelveli", "Deep-South", ["Tirunelveli Medical College"], TAEI_L1_FULL, "verified_taei"),
  seed("galaxy-tirunelveli", "Galaxy Hospital Tirunelveli", "Galaxy Tirunelveli", "Tirunelveli", "Deep-South", ["Galaxy Hospital Tirunelveli"], SUBURBAN_TRAUMA_CAPS, "verified_registry"),
  seed("tgmc-thoothukudi", "Thoothukudi Government Medical College Hospital", "Thoothukudi MC", "Thoothukudi", "Deep-South", ["Thoothukudi Medical College", "Tuticorin Medical College"], TAEI_GMC_CAPS, "verified_taei"),
  seed("gh-kovilpatti", "Government Headquarters Hospital Kovilpatti", "Kovilpatti DHQ", "Thoothukudi", "Deep-South", ["Government Hospital Kovilpatti", "Kovilpatti GH"], TAEI_DHQ_CAPS, "verified_taei"),
  seed("dhq-tenkasi", "Government District Headquarters Hospital Tenkasi", "Tenkasi DHQ", "Tenkasi", "Deep-South", ["Government Hospital Tenkasi", "Tenkasi GH"], TAEI_DHQ_CAPS, "verified_taei"),
  seed("kgmc-kanyakumari", "Kanyakumari Government Medical College Asaripallam", "Kanyakumari MC", "Kanyakumari", "Deep-South", ["Kanyakumari Government Medical College", "Asaripallam Medical College"], TAEI_GMC_CAPS, "verified_taei"),
  seed("nagercoil-dhq", "Government Hospital Nagercoil (Kottar)", "Nagercoil GH", "Kanyakumari", "Deep-South", ["Kottar Government Hospital", "Nagercoil Hospital"], TAEI_DHQ_CAPS, "verified_taei"),
];
