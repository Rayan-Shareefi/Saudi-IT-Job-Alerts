/**
 * Cybersecurity / cloud scope. Zero network, zero database.
 *
 *   npm run test:scope
 *
 * The rules (user, 2026-10-13): security and cloud only, judged from the whole
 * posting. "Security" is cyber security, never guarding (2026-12-27). DevOps/SRE/Platform out (owner, 2026-10-21); network roles only with
 * security duties. Out: IT audit, data/AI roles that merely use cloud, IT
 * support, software development, and selling security. Unclear -> Unclassified.
 *
 * Each case names the real posting or rule it exists for. A wrong "out" hides
 * a real job, so "decisive out" is asserted only where two signals agree.
 */
import { isCloudSecurityTitle, judgeScope, type TextQuality } from "../src/lib/scope";

type Want = { verdict: "in" | "out" | "unclear"; confidence?: "decisive" | "leaning"; scope?: string | null; focus?: string; final?: boolean };
type From = { department?: string; company?: string };

const SOC_DUTIES =
  "Responsibilities: Monitor SIEM alerts in Splunk and triage security incidents. Perform incident response and escalate according to playbooks. Tune use cases and correlation rules. Requirements: knowledge of EDR and MITRE ATT&CK.";
const GRC_DUTIES =
  "Responsibilities: Maintain the ISMS and ISO 27001 certification. Assess compliance with NCA ECC and SAMA CSF. Write security policies and run security risk assessments.";
const CLOUD_DUTIES =
  "Responsibilities: Build and operate workloads on AWS and Azure. Manage EKS and AKS clusters with Terraform. Design landing zones and lead cloud migration projects.";
const DEVOPS_NO_CLOUD =
  "Responsibilities: Maintain Jenkins pipelines for on-premise applications. Write Bash scripts and manage Linux servers in our data center. Support release management.";
const NETWORK_SEC_DUTIES =
  "Responsibilities: Configure and manage Palo Alto and Fortinet firewalls. Operate IDS/IPS, VPN and NAC. Implement network segmentation and zero trust access.";
const NETWORK_PLAIN =
  "Responsibilities: Configure Cisco switches and routers, manage BGP and OSPF routing, maintain the LAN and WAN, and troubleshoot connectivity for branch offices.";
const SALES_DUTIES =
  "Responsibilities: Own a sales quota for our cybersecurity portfolio. Build pipeline with enterprise customers and close deals. Partner with presales on SIEM and EDR demos.";
const DATA_ON_CLOUD =
  "Responsibilities: Build ETL pipelines in Azure Data Factory and Databricks. Model data in Synapse and Power BI. Deploy to AWS S3 and Lambda.";
/** What a security job at a hotel, a theme park or a compound asks for, in the words such postings use. */
const HOTEL_DUTIES =
  "Responsibilities: Oversee hotel security and keep guests and staff safe. Recruit and supervise the security guards, monitor CCTV and lead patrols. Write security policies, run security risk assessments and lead incident response. 3 to 8 years of experience.";
const PARK_DUTIES =
  "Key Responsibilities: Deliver security operations across the district: static guarding, vehicle screening, mobile patrols and crowd management. Manage security contractors and the security operations center. Prepare security risk assessments and handle security incidents.";
const COMPOUND_DUTIES =
  "Responsibilities: Manage the contracted security provider for staff accommodation. Check gates, patrols and CCTV. Investigate security incidents, keep the security policies up to date and support evacuation plans.";
const GUARD_COMPANY_AR =
  "بصفتك مديرا للحراسة الأمنية تتولى الإشراف على جميع العمليات الأمنية، وإدارة فريق من أفراد الأمن، وحماية الأفراد والممتلكات. المهارات: Access Control Systems, CCTV Systems, Security Audits.";
const CLOUD_SECURITY_DUTIES =
  "Responsibilities: Secure our AWS and Azure environments. Run CSPM, review IAM roles, watch GuardDuty and Microsoft Sentinel alerts, and put security controls into Terraform. Requirements: 1-3 years of experience, AZ-500 or CCSK is a plus.";
const BOILERPLATE_SECURITY_COMPANY =
  "About us: We are a leading cybersecurity company providing SOC and penetration testing services across the Kingdom. Responsibilities: Answer phone calls, greet visitors, manage meeting rooms and office supplies.";

const CASES: Array<[string, string, string, TextQuality, Want, From?]> = [
  /* ---- security, decisive ------------------------------------------------- */
  ["SOC analyst with SOC duties", "SOC Analyst - Tier 1", SOC_DUTIES, "full", { verdict: "in", confidence: "decisive", scope: "security", focus: "SOC" }],
  ["cybersecurity specialist", "Cybersecurity Specialist", SOC_DUTIES, "full", { verdict: "in", confidence: "decisive" }],
  ["Arabic cybersecurity title", "أخصائي أمن سيبراني", "المهام: مراقبة التنبيهات الأمنية والاستجابة للحوادث الأمنية. الامتثال للضوابط الأساسية للأمن السيبراني والهيئة الوطنية للأمن السيبراني.", "full", { verdict: "in", confidence: "decisive", scope: "security" }],
  ["penetration tester", "Penetration Tester", "Perform penetration testing of web applications using Burp Suite and Metasploit. Report vulnerabilities following OWASP.", "full", { verdict: "in", confidence: "decisive", focus: "Pentest" }],
  ["IAM engineer", "IAM Engineer", "Administer CyberArk privileged access and SailPoint identity governance. Enforce MFA.", "full", { verdict: "in", confidence: "decisive", focus: "IAM" }],
  ["Accenture OT Incident Response (HANDOVER §6)", "OT Incident Response", "Lead incident response for ICS and SCADA environments under IEC 62443. Perform digital forensics.", "full", { verdict: "in", confidence: "decisive" }],
  ["DevSecOps engineer", "DevSecOps Engineer", "Integrate SAST and DAST into CI/CD. Run secure code review and container scanning on Kubernetes.", "full", { verdict: "in", confidence: "decisive" }],
  ["cloud security engineer -> both", "Cloud Security Engineer", `${CLOUD_DUTIES} Implement CSPM and security controls.`, "full", { verdict: "in", confidence: "decisive", scope: "both" }],
  ["data security analyst is security, not data", "Data Security Analyst", "Operate DLP and data loss prevention controls, classify data, investigate security incidents.", "full", { verdict: "in", confidence: "decisive", scope: "security" }],

  /* ---- security without the word ------------------------------------------ */
  ["GRC specialist with cyber frameworks", "GRC Specialist", GRC_DUTIES, "full", { verdict: "in", confidence: "leaning", scope: "security", focus: "GRC" }],
  ["generic title, security duties", "Specialist II", SOC_DUTIES, "full", { verdict: "in", confidence: "leaning", scope: "security" }],
  ["detection engineer", "Detection Engineer", SOC_DUTIES, "full", { verdict: "in", confidence: "decisive" }],

  /* ---- cloud ----------------------------------------------------------------- */
  ["cloud engineer", "Cloud Engineer", CLOUD_DUTIES, "full", { verdict: "in", confidence: "decisive", scope: "cloud", focus: "Cloud" }],
  ["Arabic cloud title", "مهندس حوسبة سحابية", "المهام: إدارة خدمات AWS و Azure وبناء البنية باستخدام Terraform و Kubernetes.", "full", { verdict: "in", confidence: "decisive", scope: "cloud" }],
  ["generic title, cloud duties", "Engineer", CLOUD_DUTIES, "full", { verdict: "in", confidence: "leaning", scope: "cloud" }],

  /* ---- DevOps / SRE / platform: out by the owner's choice (2026-10-21) ------- */
  ["DevOps with cloud duties is still out", "DevOps Engineer", CLOUD_DUTIES, "full", { verdict: "out", confidence: "decisive" }],
  ["SRE with cloud duties is still out", "Site Reliability Engineer", CLOUD_DUTIES, "full", { verdict: "out", confidence: "decisive" }],
  ["platform engineer is out", "Platform Engineer", CLOUD_DUTIES, "full", { verdict: "out", confidence: "decisive" }],
  ["DevOps without cloud", "DevOps Engineer", DEVOPS_NO_CLOUD, "full", { verdict: "out", confidence: "decisive" }],
  ["DevOps snippet is out too", "Senior DevOps Engineer", "Kubernetes and CI/CD.", "snippet", { verdict: "out", confidence: "decisive" }],
  ["Azure DevOps is a pipeline tool, not cloud work", "Azure DevOps Engineer", DEVOPS_NO_CLOUD, "full", { verdict: "out", confidence: "decisive" }],
  ["Yallo Retail 'Kubernetes & Storage DevOps Engineer': Kubernetes is not a cloud name (2026-10-22)", "Kubernetes & Storage DevOps Engineer", CLOUD_DUTIES, "full", { verdict: "out", confidence: "decisive" }],
  ["must stay in: DevSecOps is security", "DevSecOps Engineer", "Integrate SAST and DAST into CI/CD pipelines and run container scanning.", "full", { verdict: "in" }],
  ["must stay in: a cloud title with DevOps in it", "Cloud DevOps Engineer (AWS)", CLOUD_DUTIES, "full", { verdict: "in", scope: "cloud" }],
  ["must stay in: cloud security with platform in it", "Cloud Security Platform Engineer", `${CLOUD_DUTIES} Implement CSPM and security controls.`, "full", { verdict: "in" }],

  /* ---- conditional families ------------------------------------------------- */
  ["infrastructure engineer with cloud duties", "Infrastructure Engineer", CLOUD_DUTIES, "full", { verdict: "in", confidence: "decisive", scope: "cloud" }],
  ["system administrator without cloud", "System Administrator", DEVOPS_NO_CLOUD, "full", { verdict: "out", confidence: "leaning" }],
  ["network engineer with security duties", "Network Engineer", NETWORK_SEC_DUTIES, "full", { verdict: "in", confidence: "decisive", scope: "security", focus: "Network Security" }],
  ["network engineer, routing only", "Network Engineer", NETWORK_PLAIN, "full", { verdict: "out", confidence: "leaning" }],
  ["network engineer, snippet only -> unclear", "Network Engineer", "Configure firewalls for branches.", "snippet", { verdict: "unclear" }],

  /* ---- excluded families ------------------------------------------------------ */
  ["CyberArk Major Account Manager (CLAUDE.md rule 5)", "Major Account Manager", SALES_DUTIES, "full", { verdict: "out", confidence: "decisive" }],
  ["GitLab Strategic Account Executive", "Strategic Account Executive - MENA", SALES_DUTIES, "full", { verdict: "out", confidence: "decisive" }],
  ["data engineer on Azure is a data job", "Data Engineer", DATA_ON_CLOUD, "full", { verdict: "out", confidence: "decisive" }],
  ["AI engineer", "AI Engineer", "Train and deploy machine learning models on AWS SageMaker.", "full", { verdict: "out" }],
  ["software engineer", "Software Engineer", "Build REST APIs in Java and React front ends. Deploy to Kubernetes.", "full", { verdict: "out" }],
  ["full stack .NET developer", "Full Stack .NET Developer", "Develop web applications with .NET and Angular.", "full", { verdict: "out", confidence: "decisive" }],
  ["IT support", "IT Support Specialist", "Resolve end-user tickets, install software, manage printers.", "full", { verdict: "out", confidence: "decisive" }],
  ["IT auditor", "IT Auditor", "Test ITGC and SOX controls, document audit findings.", "full", { verdict: "out" }],
  ["Qiddiya procurement compliance audit (HANDOVER §6)", "Senior Manager - Procurement Compliance Audit", "Audit procurement processes and vendor compliance.", "full", { verdict: "out" }],
  ["credit risk analyst", "Credit Risk Analyst", "Assess credit exposure and model probability of default.", "full", { verdict: "out" }],
  ["AML compliance", "AML Compliance Officer", "Monitor transactions for money laundering.", "full", { verdict: "out" }],
  ["physical security guard", "Security Guard", "Patrol the premises and monitor CCTV.", "full", { verdict: "out" }],
  ["receptionist at a security company", "Receptionist", BOILERPLATE_SECURITY_COMPANY, "full", { verdict: "out", confidence: "decisive" }],
  ["project manager", "IT Project Manager", "Manage project plans, budgets and stakeholders.", "full", { verdict: "out" }],
  ["ERP consultant", "SAP FICO Consultant", "Configure SAP finance modules.", "full", { verdict: "out" }],
  ["mechanical engineer", "Mechanical Engineer", "Design HVAC systems.", "full", { verdict: "out", confidence: "decisive" }],

  /* ---- excluded title but security duties -> a question, not an answer --------- */
  ["QA with heavy security testing", "QA Engineer", "Perform penetration testing, DAST and SAST, OWASP top 10 verification and vulnerability assessment.", "full", { verdict: "unclear" }],
  ["security title beats developer word", "Application Security Developer", "Run SAST and secure code review; triage OWASP findings.", "full", { verdict: "in" }],

  /* ---- GRC vocabulary without cyber content ------------------------------------- */
  ["governance with no cyber terms", "Governance Specialist", "Prepare board packs and corporate governance reports.", "full", { verdict: "out", confidence: "leaning" }],
  ["risk manager, one cyber term -> unclear", "Risk Manager", "Maintain the enterprise risk register including cyber risk.", "full", { verdict: "unclear" }],

  /* ---- snippets are never decisive ------------------------------------------------ */
  ["security title, snippet", "SOC Analyst", "Monitor SIEM alerts.", "snippet", { verdict: "in", confidence: "leaning" }],
  ["cloud title, snippet", "Cloud Engineer", "AWS and Terraform.", "snippet", { verdict: "in", confidence: "leaning" }],
  ["sales title, snippet", "Account Manager", "Sell security products.", "snippet", { verdict: "out", confidence: "leaning" }],
  ["generic title, snippet", "Consultant", "Join our team.", "snippet", { verdict: "unclear" }],

  /* ---- boilerplate is not evidence ------------------------------------------------ */
  ["generic role at a security company is not security", "Office Coordinator", BOILERPLATE_SECURITY_COMPANY, "full", { verdict: "out" }],
  ["cloud kitchen", "Cloud Kitchen Supervisor", "Run the cloud kitchen.", "full", { verdict: "out" }],
  ["marketing cloud developer", "Salesforce Marketing Cloud Developer", "Build journeys in Marketing Cloud.", "full", { verdict: "out" }],

  /* ---- found on the live board, 2026-10-13 ---------------------------------- */
  ["AWS data center facility engineer is building work", "Data Center Facility Engineer (Controls), AWS", "Maintain BMS controls, chillers and electrical systems across AWS data centers. Work with HVAC vendors.", "full", { verdict: "out" }],
  ["security managed services title", "Security Managed Services Associate Manager", SOC_DUTIES, "full", { verdict: "in", confidence: "decisive" }],
  ["partner sales director", "Director, Strategic Partnerships & Partner Sales", SALES_DUTIES, "full", { verdict: "out", confidence: "decisive" }],
  ["Qiddiya airfield pavement engineer", "Pavement Lead Engineer - Airfield Infrastructure", "Design airfield pavement.", "full", { verdict: "out" }],
  ["SEO specialist", "Senior SEO, Organic Growth & Website Experience Specialist", "Improve organic search rankings.", "full", { verdict: "out" }],
  ["rail cybersecurity stays security", "Rail Cybersecurity Engineer", SOC_DUTIES, "full", { verdict: "in", confidence: "decisive" }],
  ["sales engineer is technical (relevance.ts TECHNICAL_ANYWAY)", "Cybersecurity Sales Engineer", SOC_DUTIES, "full", { verdict: "in" }],
  ["software engineering intern", "Software Engineering Intern", "Build features in React and Node.js.", "full", { verdict: "out" }],
  ["data engineering manager", "Data Engineering Manager II", "Lead the data platform team building pipelines on AWS.", "full", { verdict: "out" }],
  ["customer support intern", "Customer Support Intern (TechOps)", "Answer customer tickets and escalate issues.", "full", { verdict: "out" }],

  /* ---- physical security is not cybersecurity (user, 2026-10-21) ---------- */
  ["Amazon physical security intern", "(Physical) Security Specialist Intern - 2027 Internship", "Support physical security operations at our sites: access badges, guard tours, incident reports.", "full", { verdict: "out", confidence: "decisive" }],
  ["Sabbar physical security specialist", "(Physical) Security Specialist", "Physical security programme for data centre buildings.", "full", { verdict: "out", confidence: "decisive" }],
  ["Ritz-Carlton loss prevention", "Loss Prevention Officer (Security Officer)", "Patrol the hotel and monitor CCTV.", "snippet", { verdict: "out", confidence: "decisive" }],
  ["DIKTUCOM CCTV manufacturing", "CCTV Manufacturing Expert, project in a Saudi Arabian Tech Company, Riyadh", "Manufacturing of CCTV cameras.", "snippet", { verdict: "out", confidence: "decisive" }],
  ["Arabic security guard", "حارس أمن", "حراسة المنشأة", "full", { verdict: "out", confidence: "decisive" }],
  ["must stay in: a cyber title beside a physical one", "Physical & Cyber Security Lead", SOC_DUTIES, "full", { verdict: "in" }],
  ["must stay in: security officer of information", "Information Security Officer", SOC_DUTIES, "full", { verdict: "in", confidence: "decisive" }],

  /* ---- guards whose title only says "security" (the owner, 2026-12-27) ----- */
  ["Adeera, Security Manager of a luxury hotel in KAFD", "Security Manager Luxury Hotel KAFD", HOTEL_DUTIES, "full", { verdict: "out", confidence: "decisive", final: true }],
  ["the same duties under the plain title", "Security Manager", HOTEL_DUTIES, "full", { verdict: "out", confidence: "decisive", final: true }],
  ["Qiddiya, Manager - Security Operations (DEL 5)", "Manager - Security Operations (DEL 5)", PARK_DUTIES, "full", { verdict: "out", final: true }],
  ["Qiddiya, Security Operations & Logistics Coordination (MAS287)", "Senior Manager - Security Operations & Logistics Coordination (MAS287)", PARK_DUTIES, "full", { verdict: "out", final: true }],
  ["Qiddiya, Event Security Lead", "Director - Event Security Lead", PARK_DUTIES, "full", { verdict: "out", final: true }],
  ["Qiddiya, Security Operations & Patrols", "Director - Security Operations & Patrols SU7", PARK_DUTIES, "full", { verdict: "out", final: true }],
  ["Qiddiya, vehicle control points and screening", "Senior Manager VCP (Vehicle Control Points) & Screening Operations", PARK_DUTIES, "full", { verdict: "out" }],
  ["Qiddiya, city security planning", "Senior Manager - Security Planning", "Security master planning across districts. Custodian of CPTED principles. Security risk assessments, security policy and planning for the built environment, crowd management.", "full", { verdict: "out", final: true }],
  ["Security Manager of staff accommodation (HB4)", "Security Manager - Property Management Staff Accommodation - 007 - HB4", COMPOUND_DUTIES, "full", { verdict: "out", final: true }],
  ["SECURE, a guard company: General Security Manager, Arabic text", "General Security Manager", GUARD_COMPANY_AR, "full", { verdict: "out", final: true }],
  ["Safety and Security Manager", "Safety and Security Manager", HOTEL_DUTIES, "full", { verdict: "out" }],
  ["Assistant Security Manager, a search snippet", "Assistant Security Manager", "Supervise guards, CCTV and patrols at the mall.", "snippet", { verdict: "out", final: true }],
  ["Security Team Leader of a hotel group", "Security Team Leader", HOTEL_DUTIES, "full", { verdict: "out", final: true }],
  ["Sofitel, Security Supervisor", "Security Supervisor", "Monitor CCTV and alarm systems.", "snippet", { verdict: "out", final: true }],
  ["Airport Security Specialist, nothing readable", "Airport Security Specialist", "", "none", { verdict: "out", final: true }],
  ["Data Center Security Manager, AWS: Amazon's buildings", "Data Center Security Manager, AWS", "Lead the guard force, badging and CCTV at our data centers. Run physical security risk assessments.", "full", { verdict: "out", final: true }],
  ["GSOC Operator watches cameras", "GSOC Operator", "Watch CCTV and alarms for our offices, dispatch guards and write reports on security incidents.", "full", { verdict: "out", final: true }],
  ["a Security Engineer for cameras and gates", "Security Engineer", "Design CCTV, access control systems, turnstiles and intrusion alarms for new buildings.", "full", { verdict: "out", confidence: "decisive", final: false }],
  ["Food Security Specialist", "Food Security Specialist", "Study national food supply and strategic stocks.", "full", { verdict: "out" }],
  ["Arabic: مدير أمن (سكيورتي)", "مدير أمن (سكيورتي)", GUARD_COMPANY_AR, "full", { verdict: "out", final: true }],
  ["Arabic: مشرف أمن at a residential compound", "مشرف أمن", "متابعة أداء شركة الخدمات الأمنية وتسجيل الملاحظات في السجل اليومي.", "full", { verdict: "out", final: true }],
  ["Arabic: موظف أمن", "موظف أمن - دوام كامل", "", "none", { verdict: "out", final: true }],

  /* ---- could be either: not shown until something says cyber ------------------ */
  ["Security Manager, only a snippet that says nothing", "Security Manager", "A leading group is hiring in Riyadh.", "snippet", { verdict: "unclear" }],
  ["Mastercard 'Security Solutions' lead, no text", "Director, West Arabia Division Lead – Security Solutions", "", "none", { verdict: "unclear" }],
  ["mostly guarding, one line about cyber", "Security Manager", `${HOTEL_DUTIES} Report cyber incidents to the IT department.`, "full", { verdict: "unclear" }],

  /* ---- must stay in: the same words, cyber work -------------------------------- */
  ["Security Specialist with cyber duties", "Security Specialist", SOC_DUTIES, "full", { verdict: "in", confidence: "decisive" }],
  ["Security Operations Manager of a SOC", "Security Operations Manager", SOC_DUTIES, "full", { verdict: "in", confidence: "decisive", focus: "SOC" }],
  ["Qiddiya 'Asset Security Operations' runs WAF, EDR and PAM", "Senior Manager - Asset Security Operations", "Lead IT, OT and application security operations. Govern WAF, EDR and PAM platforms, vulnerability management and the managed security provider.", "full", { verdict: "in", confidence: "decisive" }],
  ["Security Manager in an IT department, snippet", "Security Manager", "Join our team.", "snippet", { verdict: "in", confidence: "leaning" }, { department: "Information Technology" }],
  ["Security Consultant at sirar by stc, no text", "Security Consultant", "", "none", { verdict: "in", confidence: "leaning" }, { company: "sirar by stc" }],
  ["Sophos, Security Solutions Engineer, snippet", "Security Solutions Engineer", "Work with partners across the Kingdom.", "snippet", { verdict: "in", confidence: "leaning" }],
  ["Security Engineer, snippet", "Security Engineer", "Join a growing team in Riyadh.", "snippet", { verdict: "in", confidence: "leaning" }],
  ["Security Platform Engineer is not a platform engineer", "Security Platform Engineer", SOC_DUTIES, "full", { verdict: "in" }],
  ["a cyber job in a building with cameras", "Cyber Security Engineer", `${SOC_DUTIES} The site has CCTV, guards and access control systems.`, "full", { verdict: "in", confidence: "decisive" }],
  ["Arabic: مدير أمن المعلومات", "مدير أمن المعلومات", "إدارة أمن المعلومات والاستجابة للحوادث ومعالجة الثغرات.", "full", { verdict: "in" }],
  ["CloudTech, أمن البنية التحتية لتقنية المعلومات", "اخصائي أمن البنية التحتية لتقنية المعلومات", "إدارة جدار الحماية ومعالجة الثغرات وأنظمة SIEM.", "full", { verdict: "in" }],

  ["STS, محلل أمن نظم, nothing readable", "محلل أمن نظم من ذوي الإعاقة (سعودي الجنسية)", "", "none", { verdict: "in", confidence: "leaning" }],

  /* ---- cloud security, the job the owner is after ------------------------------ */
  ["PwC, Cloud Security SecOps Specialist", "Cloud Security SecOps Specialist", CLOUD_SECURITY_DUTIES, "full", { verdict: "in", confidence: "decisive", scope: "both", focus: "Cloud Security" }],
  ["CCDS, Cloud Security & Encryption Specialist, snippet", "Cloud Security & Encryption Specialist", "Hands-on CSPM.", "snippet", { verdict: "in", focus: "Cloud Security" }],
  ["AWS Security Engineer", "AWS Security Engineer", CLOUD_SECURITY_DUTIES, "full", { verdict: "in", confidence: "decisive", focus: "Cloud Security" }],
  ["Cloud Compliance Analyst", "Cloud Compliance Analyst", CLOUD_SECURITY_DUTIES, "full", { verdict: "in", focus: "Cloud Security" }],
  ["a Security Engineer who secures AWS and Azure", "Senior Security Engineer - (Saudi National)", "Design security controls for AWS, Azure and Google Cloud. Secure Kubernetes and Terraform, run vulnerability management and IAM reviews.", "full", { verdict: "in", confidence: "decisive", scope: "both", focus: "Cloud Security" }],
  ["Arabic: مهندس أمن السحابة", "مهندس أمن السحابة", "تأمين بيئات AWS و Azure ومعالجة الثغرات.", "full", { verdict: "in", focus: "Cloud Security" }],
  ["Arabic: أخصائي الأمن السحابي, nothing readable", "أخصائي الأمن السحابي", "", "none", { verdict: "in", focus: "Cloud Security" }],
  ["selling cloud security is sales", "Cloud Security Sales Executive", SALES_DUTIES, "full", { verdict: "out" }],
];

let failures = 0;

// The department is not the title (Devoteam, 2026-10-22).
{
  const got = judgeScope("DevOps Engineer", "Cloud", CLOUD_DUTIES, "full");
  if (got.verdict !== "out" || !got.absolute) {
    failures++;
    console.log(`FAIL  Devoteam 'DevOps Engineer' in a 'Cloud' department -> out\n      got ${got.verdict} (${got.reason})`);
  }
}

// Which titles go to the top of the board, the emails and the reading order.
const FIRST: Array<[string, boolean]> = [
  ["Cloud Security Engineer", true],
  ["Google Cloud Security Engineer.", true],
  ["Cloud Security Transformation Associate Manager", true],
  ["Azure Identity Engineer", true],
  ["Kubernetes Security Specialist", true],
  ["CSPM Analyst", true],
  ["Security Engineer – AWS", true],
  ["Cyber Security Consultant (Cloud)", true],
  ["أخصائي أمن الحوسبة السحابية", true],
  ["Cloud Security Officer", true],
  ["Cloud Engineer", false],
  ["SOC Analyst", false],
  ["Azure DevOps Security Trainer", false],
  ["Data Center Security Manager, AWS", false],
  ["(Physical) Security Specialist Intern, AWS", false],
  ["Cloud Security Sales Executive", false],
  ["Container Terminal Security Officer", false],
];
for (const [title, want] of FIRST) {
  if (isCloudSecurityTitle(title) === want) continue;
  failures++;
  console.log(`FAIL  ${want ? "is" : "is not"} a cloud security title: ${title}`);
}

for (const [name, title, body, quality, want, from] of CASES) {
  const got = judgeScope(title, from?.department, body, quality, from?.company);
  const problems: string[] = [];
  if (got.verdict !== want.verdict) problems.push(`verdict ${got.verdict} != ${want.verdict}`);
  if (want.confidence && got.confidence !== want.confidence) problems.push(`confidence ${got.confidence} != ${want.confidence}`);
  if (want.scope !== undefined && got.scope !== want.scope) problems.push(`scope ${got.scope} != ${want.scope}`);
  if (want.focus && !got.focus.includes(want.focus as never)) problems.push(`focus [${got.focus}] lacks ${want.focus}`);
  if (want.final !== undefined && Boolean(got.absolute) !== want.final) problems.push(want.final ? "a model could overrule it" : "no model could overrule it");
  if (got.verdict === "in" && got.evidence.length === 0 && quality === "full") problems.push("in without evidence");
  if (problems.length) {
    failures++;
    console.log(`FAIL  ${name}\n      ${problems.join("; ")}\n      reason: ${got.reason}; sec=[${got.securityTerms}] cloud=[${got.cloudTerms}]`);
  }
}
const total = CASES.length + FIRST.length + 1;
console.log(`\nscope: ${total - failures}/${total} correct`);
if (failures > 0) process.exit(1);
