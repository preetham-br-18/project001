import type {
  DocumentEmblemKey,
  DocumentPatternStyle,
  DocumentTemplate,
  DocumentTemplateType,
  DocumentThemeConfig,
  DomainItem,
} from '../types.ts';

export interface DomainThemePreset extends DocumentThemeConfig {
  domainId: string;
  domainName: string;
  roleTitle: string;
  offerSubheadline: string;
  offerIntro: string;
  offerBody: string;
  offerTerms: string[];
  certSubheadline: string;
  certCitation: string;
  certHonorsNote: string;
}

export const DOCUMENT_PATTERN_OPTIONS: Array<{ value: DocumentPatternStyle; label: string }> = [
  { value: 'neural_mesh', label: 'Neural Network Mesh' },
  { value: 'code_grid', label: 'Browser & Code Grid' },
  { value: 'analytics_bars', label: 'Data Analytics Matrix' },
  { value: 'security_circuit', label: 'Cyber Shield & Circuit' },
  { value: 'mobile_wireframe', label: 'Mobile App Wireframe' },
  { value: 'bezier_geometry', label: 'UI/UX Bezier Geometry' },
  { value: 'executive_waves', label: 'Executive KPI Waves' },
  { value: 'cloud_topology', label: 'Cloud Cluster Topology' },
  { value: 'iot_waves', label: 'IoT Telemetry Waves' },
  { value: 'growth_orbit', label: 'Growth Funnel Orbit' },
  { value: 'architecture_blueprint', label: 'System Blueprint Grid' },
  { value: 'terminal_matrix', label: 'Python Terminal Matrix' },
  { value: 'enterprise_columns', label: 'Enterprise Microservice Pillars' },
  { value: 'schema_nodes', label: 'Relational Schema Nodes' },
  { value: 'blockchain_hex', label: 'Cryptographic Hex Lattice' },
  { value: 'typography_prism', label: 'Graphic Typography Prism' },
  { value: 'editorial_frames', label: 'Storyboard & Media Frames' },
  { value: 'fintech_ledger', label: 'FinTech Quantitative Ledger' },
  { value: 'people_constellation', label: 'Talent Constellation' },
  { value: 'venture_compass', label: 'Venture Compass Grid' },
  { value: 'signal_waveform', label: 'ECE Signal Waveform & Silicon' },
];

export const DOCUMENT_EMBLEM_OPTIONS: Array<{ value: DocumentEmblemKey; label: string }> = [
  { value: 'ai_brain', label: 'Neural Core Emblem' },
  { value: 'web_browser', label: 'Browser Code Emblem' },
  { value: 'data_chart', label: 'Analytics Chart Emblem' },
  { value: 'cyber_shield', label: 'Security Shield Emblem' },
  { value: 'mobile_app', label: 'Mobile Frame Emblem' },
  { value: 'ui_layers', label: 'Design Layers Emblem' },
  { value: 'biz_trend', label: 'Business Trend Emblem' },
  { value: 'cloud_cluster', label: 'Cloud Infrastructure Emblem' },
  { value: 'iot_antenna', label: 'IoT Signal Emblem' },
  { value: 'marketing_signal', label: 'Growth Signal Emblem' },
  { value: 'eng_gears', label: 'Systems Architecture Emblem' },
  { value: 'python_shell', label: 'Python Shell Emblem' },
  { value: 'java_core', label: 'Enterprise Core Emblem' },
  { value: 'db_cylinder', label: 'Database Vault Emblem' },
  { value: 'chain_cube', label: 'Blockchain Cube Emblem' },
  { value: 'graphic_pen', label: 'Vector Pen Emblem' },
  { value: 'media_aperture', label: 'Media Aperture Emblem' },
  { value: 'fintech_vault', label: 'FinTech Seal Emblem' },
  { value: 'hr_network', label: 'People Network Emblem' },
  { value: 'startup_rocket', label: 'Venture Trajectory Emblem' },
  { value: 'ece_chip', label: 'Silicon Microchip Emblem' },
];

export const DEFAULT_SIGNATORY = {
  signatoryName: 'VirIntern Mentorship Board',
  signatoryTitle: 'Director of Programs & Credentialing',
  signatoryDepartment: 'VirIntern Office of Academic & Industry Affairs',
};

const PRESET_LIST: DomainThemePreset[] = [
  {
    domainId: 'ai-ml',
    domainName: 'Artificial Intelligence and Machine Learning',
    primaryColor: '#3730A3',
    secondaryColor: '#06B6D4',
    surfaceTint: '#EEF2FF',
    patternStyle: 'neural_mesh',
    emblemKey: 'ai_brain',
    codePrefix: 'AIML',
    badgeText: 'AI & ML TRACK',
    roleTitle: 'Artificial Intelligence & Machine Learning Intern',
    offerSubheadline: 'Applied Neural Architectures, Model Evaluation & Responsible AI Delivery',
    offerIntro:
      'Following a review of your academic alignment and technical readiness, VirIntern formally appoints you to the Artificial Intelligence & Machine Learning Virtual Internship cohort.',
    offerBody:
      'During this structured program, you will design reproducible training pipelines, benchmark neural architectures, evaluate model generalization metrics, and ship documented AI workflows under VirIntern rubric verification.',
    offerTerms: [
      'Complete all 5 sequential AI/ML project milestones within the assigned cohort duration.',
      'Ensure all model scripts, dataset preprocessing notebooks, and evaluation metrics are original and reproducible.',
      'Adhere to responsible AI standards, data privacy safeguards, and VirIntern academic integrity policies.',
      'Maintain a minimum 70/100 score per milestone to qualify for official completion credentials.',
    ],
    certSubheadline: 'Verified Mastery in Neural Systems, Model Engineering & Applied Intelligence',
    certCitation:
      'has demonstrated rigorous applied proficiency across data engineering, model training, neural architecture evaluation, and production AI deployment in the',
    certHonorsNote: 'Awarded upon 100% verified completion of five progressive AI/ML milestones.',
  },
  {
    domainId: 'web-dev',
    domainName: 'Web Development',
    primaryColor: '#1D4ED8',
    secondaryColor: '#38BDF8',
    surfaceTint: '#EFF6FF',
    patternStyle: 'code_grid',
    emblemKey: 'web_browser',
    codePrefix: 'WEB',
    badgeText: 'WEB ENGINEERING',
    roleTitle: 'Full-Stack Web Development Intern',
    offerSubheadline: 'Modern Frontend Interfaces, REST Architecture & Production Web Delivery',
    offerIntro:
      'We are delighted to extend this formal appointment for the Web Development Virtual Internship track at VirIntern.',
    offerBody:
      'Across five progressive milestones, you will architect accessible responsive interfaces, integrate typed API contracts, enforce client-server security hygiene, and deploy production-ready web builds.',
    offerTerms: [
      'Submit live deployment URLs and clean source repositories for each of the 5 web engineering milestones.',
      'Follow semantic HTML, responsive accessibility, and secure authentication best practices.',
      'All submitted codebases must pass automated rubric evaluation and mentor verification at 70% or above.',
      'Official completion credentials unlock strictly upon 100% milestone verification.',
    ],
    certSubheadline: 'Verified Mastery in Responsive Web Architecture & Full-Stack Delivery',
    certCitation:
      'has successfully engineered and deployed five verified full-stack web applications meeting production UI, API, and security standards in the',
    certHonorsNote: 'Issued for verified full-stack project execution across all cohort stages.',
  },
  {
    domainId: 'data-science',
    domainName: 'Data Science and Data Analytics',
    primaryColor: '#6D28D9',
    secondaryColor: '#A855F7',
    surfaceTint: '#F5F3FF',
    patternStyle: 'analytics_bars',
    emblemKey: 'data_chart',
    codePrefix: 'DS',
    badgeText: 'DATA SCIENCE',
    roleTitle: 'Data Science & Analytics Intern',
    offerSubheadline: 'Statistical Inference, Exploratory Modeling & Executive Visual Storytelling',
    offerIntro:
      'VirIntern is pleased to appoint you to the Data Science & Data Analytics Virtual Internship track.',
    offerBody:
      'Your internship deliverables span statistical data wrangling, hypothesis-driven exploratory analysis, predictive modeling, and clear visual reporting grounded in verifiable datasets.',
    offerTerms: [
      'Document data provenance, cleaning transformations, and validation splits transparently in each submission.',
      'Deliver reproducible analytical notebooks and legible data visualizations across all 5 milestones.',
      'Avoid fabricated metrics; all charts and conclusions must trace directly to source datasets.',
      'Achieve verified approval on every milestone to earn the VirIntern Completion Certificate.',
    ],
    certSubheadline: 'Verified Mastery in Statistical Modeling & Analytical Intelligence',
    certCitation:
      'has demonstrated disciplined quantitative reasoning, exploratory data analysis, and predictive model validation across five verified deliverables in the',
    certHonorsNote: 'Recognized for analytical accuracy and reproducible reporting.',
  },
  {
    domainId: 'cybersecurity',
    domainName: 'Cybersecurity',
    primaryColor: '#0F172A',
    secondaryColor: '#14B8A6',
    surfaceTint: '#F0FDFA',
    patternStyle: 'security_circuit',
    emblemKey: 'cyber_shield',
    codePrefix: 'CYB',
    badgeText: 'CYBERSECURITY',
    roleTitle: 'Cybersecurity & Threat Analysis Intern',
    offerSubheadline: 'Defensive Hardening, Vulnerability Assessment & Ethical Security Audits',
    offerIntro:
      'You are hereby offered an official virtual internship appointment in the Cybersecurity engineering track at VirIntern.',
    offerBody:
      'Throughout the program, you will execute structured threat modeling, OWASP risk assessments, network packet inspections, and remediation hardening within authorized sandbox environments.',
    offerTerms: [
      'Conduct all security testing strictly within authorized VirIntern labs and locally controlled sandboxes.',
      'Never run unauthorized scans against third-party systems or external networks.',
      'Document reproducible mitigation patches and defensive controls for all 5 security milestones.',
      'Compliance with VirIntern’s ethical security charter is mandatory throughout the tenure.',
    ],
    certSubheadline: 'Verified Mastery in Security Hardening, Risk Assessment & Threat Defense',
    certCitation:
      'has completed five verified defensive engineering, vulnerability analysis, and ethical security hardening assessments in the',
    certHonorsNote: 'Certified under VirIntern Ethical Security & Defensive Practice Standards.',
  },
  {
    domainId: 'app-dev',
    domainName: 'App Development',
    primaryColor: '#047857',
    secondaryColor: '#34D399',
    surfaceTint: '#ECFDF5',
    patternStyle: 'mobile_wireframe',
    emblemKey: 'mobile_app',
    codePrefix: 'APP',
    badgeText: 'MOBILE APPS',
    roleTitle: 'Mobile Application Development Intern',
    offerSubheadline: 'Cross-Platform Mobile Architecture, Offline Resilience & Native UX',
    offerIntro:
      'VirIntern congratulates you on your selection for the Mobile App Development Virtual Internship.',
    offerBody:
      'You will build responsive mobile experiences, implement persistent state management, integrate REST endpoints cleanly, and package stable cross-platform application builds.',
    offerTerms: [
      'Deliver functional source builds, screen walkthroughs, and architecture notes for all 5 milestones.',
      'Ensure smooth mobile navigation, form validation, and resilient offline/error handling.',
      'All submissions require a minimum 70% evaluation score and mentor verification.',
      'Maintain original authorship across every submitted mobile screen and module.',
    ],
    certSubheadline: 'Verified Mastery in Cross-Platform Mobile Engineering',
    certCitation:
      'has designed, architected, and verified five progressive mobile application deliverables demonstrating responsive UX and state reliability in the',
    certHonorsNote: 'Awarded for end-to-end mobile engineering execution.',
  },
  {
    domainId: 'ui-ux',
    domainName: 'UI/UX Design',
    primaryColor: '#BE185D',
    secondaryColor: '#FB7185',
    surfaceTint: '#FFF1F2',
    patternStyle: 'bezier_geometry',
    emblemKey: 'ui_layers',
    codePrefix: 'UIUX',
    badgeText: 'PRODUCT DESIGN',
    roleTitle: 'Product UI/UX Design Intern',
    offerSubheadline: 'Human-Centered Research, Design Token Systems & Interactive Prototyping',
    offerIntro:
      'We are pleased to invite you into the VirIntern UI/UX Design Virtual Internship cohort.',
    offerBody:
      'Across five structured design sprints, you will synthesize user journeys, craft typographically disciplined design systems, validate interactive prototypes, and document usability findings.',
    offerTerms: [
      'Provide accessible interactive prototype links, component token specs, and design rationale for each milestone.',
      'Ensure WCAG-compliant contrast, clear visual hierarchy, and responsive layout grids.',
      'All design assets must represent your original creative problem-solving.',
      'Pass every milestone review at 70/100 or above to unlock your final design credential.',
    ],
    certSubheadline: 'Verified Mastery in Product Experience, Interaction & Design Systems',
    certCitation:
      'has delivered five verified product design case studies encompassing user research, interactive prototyping, and scalable design systems in the',
    certHonorsNote: 'Recognized for user-centered design craft and visual precision.',
  },
  {
    domainId: 'business-analytics',
    domainName: 'Business Analytics',
    primaryColor: '#B45309',
    secondaryColor: '#F59E0B',
    surfaceTint: '#FFFBEB',
    patternStyle: 'executive_waves',
    emblemKey: 'biz_trend',
    codePrefix: 'BA',
    badgeText: 'BUSINESS ANALYTICS',
    roleTitle: 'Business Analytics & Strategy Intern',
    offerSubheadline: 'KPI Architecture, Cohort Modeling & Decision-Ready Executive Dashboards',
    offerIntro:
      'VirIntern formally appoints you to the Business Analytics Virtual Internship program.',
    offerBody:
      'You will translate operational business datasets into actionable KPI models, cohort retention diagnostics, financial sensitivity analyses, and executive decision memos.',
    offerTerms: [
      'Present verifiable spreadsheet/BI models, SQL queries, and executive summaries across all 5 milestones.',
      'Ensure financial formulas, unit metrics, and strategic assumptions are clearly documented.',
      'Meet the 70/100 benchmark across each deliverable to progress sequentially.',
      'Uphold VirIntern confidentiality and analytical integrity guidelines.',
    ],
    certSubheadline: 'Verified Mastery in Business Intelligence & Quantitative Strategy',
    certCitation:
      'has completed five verified analytical case engagements translating operational datasets into executive KPI frameworks in the',
    certHonorsNote: 'Certified for quantitative decision modeling and dashboard clarity.',
  },
  {
    domainId: 'cloud-computing',
    domainName: 'Cloud Computing',
    primaryColor: '#0369A1',
    secondaryColor: '#38BDF8',
    surfaceTint: '#F0F9FF',
    patternStyle: 'cloud_topology',
    emblemKey: 'cloud_cluster',
    codePrefix: 'CLD',
    badgeText: 'CLOUD & DEVOPS',
    roleTitle: 'Cloud Infrastructure & DevOps Intern',
    offerSubheadline: 'Container Orchestration, Infrastructure as Code & Resilient CI/CD Pipelines',
    offerIntro:
      'Welcome to VirIntern. This letter confirms your selection as a Cloud Computing Virtual Intern.',
    offerBody:
      'You will architect fault-tolerant cloud topologies, author declarative container and Terraform configurations, automate CI/CD delivery pipelines, and verify observability safeguards.',
    offerTerms: [
      'Submit reproducible Dockerfiles, IaC manifests, architecture diagrams, and pipeline configs.',
      'Never commit live cloud secrets, private credentials, or unrestricted IAM policies in repositories.',
      'Demonstrate cost-aware scaling and security boundary verification across all 5 milestones.',
      'Completion credentials require 100% verified pass status across the track.',
    ],
    certSubheadline: 'Verified Mastery in Cloud Topology, Containers & Automated Delivery',
    certCitation:
      'has architected and verified five cloud-native infrastructure, containerization, and CI/CD automation deliverables in the',
    certHonorsNote: 'Recognized for production reliability and infrastructure discipline.',
  },
  {
    domainId: 'iot',
    domainName: 'Internet of Things (IoT)',
    primaryColor: '#0E7490',
    secondaryColor: '#2DD4BF',
    surfaceTint: '#ECFEFF',
    patternStyle: 'iot_waves',
    emblemKey: 'iot_antenna',
    codePrefix: 'IOT',
    badgeText: 'CONNECTED IOT',
    roleTitle: 'IoT Systems & Edge Telemetry Intern',
    offerSubheadline: 'Sensor Interfacing, MQTT Telemetry Pipelines & Smart Edge Automation',
    offerIntro:
      'VirIntern is pleased to issue this official appointment for the Internet of Things (IoT) Virtual Internship.',
    offerBody:
      'Your milestones cover microcontroller firmware architecture, low-latency MQTT sensor messaging, threshold-based edge automation, and live cloud telemetry monitoring dashboards.',
    offerTerms: [
      'Provide firmware source code, wiring/protocol diagrams, and telemetry logs for all 5 milestones.',
      'Ensure clean sensor calibration, payload validation, and power/bandwidth discipline.',
      'Hardware simulations or physical microcontroller testbeds must be accurately documented.',
      'Maintain a passing threshold of 70/100 across every sequential milestone.',
    ],
    certSubheadline: 'Verified Mastery in Edge Firmware & Connected Sensor Architectures',
    certCitation:
      'has successfully engineered and validated five IoT firmware, MQTT telemetry, and edge automation deliverables in the',
    certHonorsNote: 'Awarded for connected hardware-to-cloud integration proficiency.',
  },
  {
    domainId: 'digital-marketing',
    domainName: 'Digital Marketing',
    primaryColor: '#C2410C',
    secondaryColor: '#FB923C',
    surfaceTint: '#FFF7ED',
    patternStyle: 'growth_orbit',
    emblemKey: 'marketing_signal',
    codePrefix: 'DM',
    badgeText: 'GROWTH MARKETING',
    roleTitle: 'Digital Marketing & Growth Strategy Intern',
    offerSubheadline: 'Search Optimization, Acquisition Funnels & Performance Attribution',
    offerIntro:
      'Congratulations on being appointed to the Digital Marketing Virtual Internship track at VirIntern.',
    offerBody:
      'You will construct data-backed SEO audits, structured acquisition campaign architectures, conversion copy frameworks, and attribution models focused on measurable ROI.',
    offerTerms: [
      'Deliver structured SEO audits, campaign briefs, funnel maps, and analytics reports across 5 milestones.',
      'All campaign projections must state explicit assumptions and avoid fabricated performance claims.',
      'Adhere to ethical advertising, brand voice, and user privacy standards.',
      'Complete all 5 verified milestones to unlock your VirIntern completion credentials.',
    ],
    certSubheadline: 'Verified Mastery in Performance Strategy, SEO & Growth Analytics',
    certCitation:
      'has formulated and verified five comprehensive acquisition, search optimization, and conversion analytics strategies in the',
    certHonorsNote: 'Certified for structured funnel thinking and measurable growth design.',
  },
  {
    domainId: 'software-engineering',
    domainName: 'Software Engineering',
    primaryColor: '#1E3A8A',
    secondaryColor: '#60A5FA',
    surfaceTint: '#EFF6FF',
    patternStyle: 'architecture_blueprint',
    emblemKey: 'eng_gears',
    codePrefix: 'SWE',
    badgeText: 'SOFTWARE ENG',
    roleTitle: 'Software Engineering Intern',
    offerSubheadline: 'Clean Architecture, SOLID Design Patterns, Testing & Scalable Systems',
    offerIntro:
      'VirIntern formally appoints you to the Software Engineering Virtual Internship cohort.',
    offerBody:
      'Across five progressive engineering deliverables, you will apply SOLID design principles, modular domain modeling, automated unit/integration testing, and maintainable system design.',
    offerTerms: [
      'Maintain clean modular architecture, version-controlled commits, and automated test suites.',
      'Document architectural trade-offs, edge cases, and complexity analysis in every milestone.',
      'All submissions undergo automated rubric checks and mentor code verification.',
      'Achieving 100% milestone completion qualifies you for official certification.',
    ],
    certSubheadline: 'Verified Mastery in Modular Software Architecture & Engineering Rigor',
    certCitation:
      'has demonstrated sound software architecture, automated test coverage, and disciplined system engineering across five verified milestones in the',
    certHonorsNote: 'Recognized for clean design patterns and engineering reliability.',
  },
  {
    domainId: 'python-dev',
    domainName: 'Python Programming',
    primaryColor: '#1E40AF',
    secondaryColor: '#EAB308',
    surfaceTint: '#FEFCE8',
    patternStyle: 'terminal_matrix',
    emblemKey: 'python_shell',
    codePrefix: 'PY',
    badgeText: 'PYTHON TRACK',
    roleTitle: 'Python Backend & Automation Intern',
    offerSubheadline: 'Typed Python Engineering, FastAPI Services, AsyncIO & Pytest Verification',
    offerIntro:
      'We are pleased to confirm your selection for the Python Programming Virtual Internship at VirIntern.',
    offerBody:
      'You will build clean Pythonic packages, asynchronous automation workflows, FastAPI REST microservices with Pydantic validation, and comprehensive Pytest verification suites.',
    offerTerms: [
      'Write PEP-8 compliant, type-annotated Python modules accompanied by automated Pytest suites.',
      'Include clear dependency manifests (requirements/pyproject) and README instructions.',
      'Pass each milestone evaluation at 70/100 or higher to unlock subsequent projects.',
      'Maintain strict code originality throughout the 1-month cohort.',
    ],
    certSubheadline: 'Verified Mastery in Typed Python Architecture & Service Automation',
    certCitation:
      'has built and verified five modular Python applications featuring asynchronous workflows, typed APIs, and automated Pytest suites in the',
    certHonorsNote: 'Issued for idiomatic Python execution and test-driven engineering.',
  },
  {
    domainId: 'java-dev',
    domainName: 'Java Programming',
    primaryColor: '#B91C1C',
    secondaryColor: '#F87171',
    surfaceTint: '#FEF2F2',
    patternStyle: 'enterprise_columns',
    emblemKey: 'java_core',
    codePrefix: 'JAVA',
    badgeText: 'JAVA ENTERPRISE',
    roleTitle: 'Java & Enterprise Backend Intern',
    offerSubheadline: 'Object-Oriented Patterns, Spring Boot Services & Concurrent Engineering',
    offerIntro:
      'VirIntern officially welcomes you to the Java Programming Virtual Internship program.',
    offerBody:
      'Through five structured enterprise projects, you will implement clean object-oriented abstractions, Spring Boot REST controllers, JPA persistence layers, and JUnit regression suites.',
    offerTerms: [
      'Follow strongly typed Java conventions, clean layered packaging, and exception-handling boundaries.',
      'Provide compilable Maven/Gradle projects and JUnit test verification in your submissions.',
      'Each milestone requires a minimum verified score of 70/100 for advancement.',
      'Complete all 5 deliverables to receive official completion and appreciation credentials.',
    ],
    certSubheadline: 'Verified Mastery in Enterprise Java Architecture & Backend Systems',
    certCitation:
      'has engineered and verified five enterprise-grade Java and Spring Boot service milestones upholding strict OOP and testing standards in the',
    certHonorsNote: 'Awarded for resilient enterprise Java design.',
  },
  {
    domainId: 'database-management',
    domainName: 'Database Management',
    primaryColor: '#065F46',
    secondaryColor: '#10B981',
    surfaceTint: '#ECFDF5',
    patternStyle: 'schema_nodes',
    emblemKey: 'db_cylinder',
    codePrefix: 'DBM',
    badgeText: 'DATA SYSTEMS',
    roleTitle: 'Database Architecture & Engineering Intern',
    offerSubheadline: 'Relational Normalization, Query Tuning, ACID Integrity & NoSQL Modeling',
    offerIntro:
      'This letter confirms your formal appointment as a Database Management Virtual Intern with VirIntern.',
    offerBody:
      'You will design normalized relational schemas (3NF/BCNF), analyze query execution plans, eliminate N+1 bottlenecks with composite indexing, and implement transaction-safe data layers.',
    offerTerms: [
      'Submit reproducible DDL migrations, ER diagrams, EXPLAIN benchmarks, and integrity tests.',
      'Demonstrate safe parameterized query design with zero SQL injection exposure.',
      'Clear every milestone at 70/100 or above under mentor verification.',
      'All database benchmarks must reflect genuine test runs.',
    ],
    certSubheadline: 'Verified Mastery in Relational Schema Design & Query Optimization',
    certCitation:
      'has designed, normalized, benchmarked, and secured five database engineering deliverables across SQL and NoSQL paradigms in the',
    certHonorsNote: 'Certified for transactional integrity and schema optimization.',
  },
  {
    domainId: 'blockchain-dev',
    domainName: 'Blockchain Development',
    primaryColor: '#5B21B6',
    secondaryColor: '#8B5CF6',
    surfaceTint: '#F5F3FF',
    patternStyle: 'blockchain_hex',
    emblemKey: 'chain_cube',
    codePrefix: 'BLK',
    badgeText: 'WEB3 & SOLIDITY',
    roleTitle: 'Blockchain & Smart Contract Engineering Intern',
    offerSubheadline: 'Solidity Architecture, Security Audits, Gas Optimization & dApp Integration',
    offerIntro:
      'VirIntern is delighted to appoint you to the Blockchain Development Virtual Internship track.',
    offerBody:
      'Across five progressive Web3 milestones, you will author Solidity smart contracts, guard against reentrancy and overflow vectors, optimize gas profiles, and test dApp frontends on local testnets.',
    offerTerms: [
      'Deploy and test contracts strictly on local Hardhat/Anvil nodes or public testnets—never mainnet funds.',
      'Include automated security unit tests verifying access control and state invariants.',
      'Achieve a verified minimum score of 70/100 on all 5 Web3 milestones.',
      'Follow ethical smart-contract disclosure and engineering best practices.',
    ],
    certSubheadline: 'Verified Mastery in Smart Contract Engineering & Cryptographic Integrity',
    certCitation:
      'has developed, audited, and verified five decentralized smart contract and Web3 integration milestones in the',
    certHonorsNote: 'Recognized for security-first smart contract verification.',
  },
  {
    domainId: 'graphic-design',
    domainName: 'Graphic Design',
    primaryColor: '#A21CAF',
    secondaryColor: '#EC4899',
    surfaceTint: '#FDF4FF',
    patternStyle: 'typography_prism',
    emblemKey: 'graphic_pen',
    codePrefix: 'GD',
    badgeText: 'VISUAL IDENTITY',
    roleTitle: 'Graphic Design & Brand Systems Intern',
    offerSubheadline: 'Brand Typography, Vector Craft, Editorial Grid Systems & Print Deliverables',
    offerIntro:
      'VirIntern warmly welcomes you to the Graphic Design Virtual Internship cohort.',
    offerBody:
      'You will build cohesive brand identity manuals, crisp vector emblems, typographic hierarchy systems, and high-resolution digital and print-ready campaign collateral.',
    offerTerms: [
      'Submit high-resolution vector/PDF exports and structured brand guideline breakdowns for all 5 tasks.',
      'Ensure original composition, licensed typography usage, and color-contrast precision.',
      'Meet the 70/100 review benchmark across each design sprint.',
      'Completion certificates are awarded strictly upon full milestone verification.',
    ],
    certSubheadline: 'Verified Mastery in Brand Identity, Typography & Visual Communication',
    certCitation:
      'has crafted and presented five verified brand identity, vector artwork, and editorial layout deliverables in the',
    certHonorsNote: 'Awarded for visual originality and typographic craft.',
  },
  {
    domainId: 'content-creation',
    domainName: 'Content Creation',
    primaryColor: '#9F1239',
    secondaryColor: '#F43F5E',
    surfaceTint: '#FFF1F2',
    patternStyle: 'editorial_frames',
    emblemKey: 'media_aperture',
    codePrefix: 'CC',
    badgeText: 'MEDIA & STORY',
    roleTitle: 'Digital Content & Technical Storytelling Intern',
    offerSubheadline: 'Editorial Structure, Multi-Format Storyboarding & Audience Retention Craft',
    offerIntro:
      'We are pleased to offer you an official virtual internship position in Content Creation at VirIntern.',
    offerBody:
      'Your program focuses on technical editorial clarity, structured video storyboarding, cross-channel distribution frameworks, and measurable audience retention optimization.',
    offerTerms: [
      'Deliver original scripts, storyboards, editorial articles, and distribution calendars for all 5 tasks.',
      'Properly attribute any referenced facts, benchmarks, or third-party media assets.',
      'Pass each deliverable at 70/100 or higher under mentor verification.',
      'Maintain high editorial integrity across all published assignments.',
    ],
    certSubheadline: 'Verified Mastery in Editorial Storytelling & Multi-Channel Production',
    certCitation:
      'has produced and verified five structured content creation, scriptwriting, and audience strategy deliverables in the',
    certHonorsNote: 'Certified for narrative clarity and multi-platform polish.',
  },
  {
    domainId: 'fintech',
    domainName: 'Finance and FinTech',
    primaryColor: '#064E3B',
    secondaryColor: '#D97706',
    surfaceTint: '#ECFDF5',
    patternStyle: 'fintech_ledger',
    emblemKey: 'fintech_vault',
    codePrefix: 'FIN',
    badgeText: 'FINANCE & FINTECH',
    roleTitle: 'Quantitative Finance & FinTech Intern',
    offerSubheadline: 'Financial Modeling, Payment Infrastructure, Risk Scoring & Ledger Accuracy',
    offerIntro:
      'VirIntern formally appoints you to the Finance & FinTech Virtual Internship program.',
    offerBody:
      'Throughout five structured deliverables, you will engineer financial valuation models, payment reconciliation flows, anomaly/fraud detection heuristics, and risk-adjusted backtests.',
    offerTerms: [
      'Use only synthetic or historical public datasets—never expose real financial or personal payment data.',
      'Verify calculation precision, rounding invariants, and regulatory safety notes in each milestone.',
      'Achieve verified approval (70/100+) across all 5 program deliverables.',
      'Uphold strict quantitative transparency across all models.',
    ],
    certSubheadline: 'Verified Mastery in Financial Systems, Risk Modeling & FinTech Engineering',
    certCitation:
      'has designed and validated five quantitative valuation, payment flow, and financial risk deliverables in the',
    certHonorsNote: 'Issued for ledger precision and analytical rigor.',
  },
  {
    domainId: 'hr-management',
    domainName: 'Human Resources and Management',
    primaryColor: '#0F766E',
    secondaryColor: '#3B82F6',
    surfaceTint: '#F0FDFA',
    patternStyle: 'people_constellation',
    emblemKey: 'hr_network',
    codePrefix: 'HR',
    badgeText: 'PEOPLE & OPS',
    roleTitle: 'Human Resources & Talent Operations Intern',
    offerSubheadline: 'Structured Hiring Rubrics, People Analytics & Organizational Frameworks',
    offerIntro:
      'VirIntern congratulates you on your selection for the Human Resources & Management Virtual Internship.',
    offerBody:
      'You will design competency-based interview scorecards, onboarding playbooks, retention analytics frameworks, and fair workplace policy manuals.',
    offerTerms: [
      'Submit structured HR playbooks, competency matrices, and anonymized people-analytics frameworks.',
      'Ensure fairness, non-discrimination, and clear workplace compliance principles in every deliverable.',
      'Complete all 5 sequential milestones with verified approval scores of 70/100 or above.',
      'Demonstrate empathetic, metrics-informed organizational leadership.',
    ],
    certSubheadline: 'Verified Mastery in Talent Systems & Organizational Management',
    certCitation:
      'has authored and verified five structured talent acquisition, people analytics, and organizational design deliverables in the',
    certHonorsNote: 'Awarded for structured people-operations excellence.',
  },
  {
    domainId: 'entrepreneurship',
    domainName: 'Entrepreneurship and Business Development',
    primaryColor: '#9A3412',
    secondaryColor: '#F97316',
    surfaceTint: '#FFF7ED',
    patternStyle: 'venture_compass',
    emblemKey: 'startup_rocket',
    codePrefix: 'ENT',
    badgeText: 'VENTURE BUILD',
    roleTitle: 'Entrepreneurship & Venture Strategy Intern',
    offerSubheadline: 'Venture Validation, Unit Economics, Go-To-Market & Investor Readiness',
    offerIntro:
      'We are pleased to appoint you to the Entrepreneurship & Business Development Virtual Internship at VirIntern.',
    offerBody:
      'You will test venture hypotheses via Lean Canvas modeling, derive realistic CAC/LTV unit economics, craft competitive go-to-market blueprints, and assemble an investor-grade pitch deck.',
    offerTerms: [
      'Deliver structured market validation memos, financial unit-economic models, and GTM execution plans.',
      'Ground TAM/SAM/SOM and revenue projections in verifiable assumptions.',
      'Pass all 5 progressive milestones with verified mentor feedback (70/100 minimum).',
      'Official completion credentials unlock upon 100% track verification.',
    ],
    certSubheadline: 'Verified Mastery in Venture Design, Unit Economics & GTM Strategy',
    certCitation:
      'has formulated and defended five verified venture validation, unit economics, and go-to-market strategy deliverables in the',
    certHonorsNote: 'Certified for commercial clarity and entrepreneurial execution.',
  },
  {
    domainId: 'ece-engineering',
    domainName: 'Electronics & Communication (ECE)',
    primaryColor: '#155E75',
    secondaryColor: '#6366F1',
    surfaceTint: '#ECFEFF',
    patternStyle: 'signal_waveform',
    emblemKey: 'ece_chip',
    codePrefix: 'ECE',
    badgeText: 'ECE & EMBEDDED',
    roleTitle: 'Electronics, Embedded & Signal Processing Intern',
    offerSubheadline: 'Microcontroller Firmware, DSP Pipelines & Hardware-Software Interfacing',
    offerIntro:
      'VirIntern formally appoints you to the Electronics & Communication (ECE) Virtual Internship track.',
    offerBody:
      'Across five structured technical milestones, you will architect embedded C/C++ firmware, implement digital signal filtering and FFT telemetry, and verify reliable serial hardware interfaces.',
    offerTerms: [
      'Provide circuit/block diagrams, embedded firmware code, and signal analysis plots for all 5 tasks.',
      'Document sampling rates, timing constraints, and fault-handling safeguards clearly.',
      'Each submission must achieve at least 70/100 under rubric and mentor review.',
      'Earn official ECE completion credentials strictly after all 5 milestones are verified.',
    ],
    certSubheadline: 'Verified Mastery in Embedded Systems & Digital Signal Engineering',
    certCitation:
      'has engineered and validated five embedded microcontroller, signal processing, and hardware-telemetry deliverables in the',
    certHonorsNote: 'Issued for precision embedded architecture and signal integrity.',
  },
];

const PRESET_BY_ID = new Map<string, DomainThemePreset>(
  PRESET_LIST.map((p) => [p.domainId, p])
);

const DYNAMIC_PALETTES: Array<{ primary: string; secondary: string; tint: string }> = [
  { primary: '#1E3A8A', secondary: '#0EA5E9', tint: '#EFF6FF' },
  { primary: '#3730A3', secondary: '#22D3EE', tint: '#EEF2FF' },
  { primary: '#0F766E', secondary: '#14B8A6', tint: '#F0FDFA' },
  { primary: '#6D28D9', secondary: '#C084FC', tint: '#F5F3FF' },
  { primary: '#047857', secondary: '#10B981', tint: '#ECFDF5' },
  { primary: '#B45309', secondary: '#F59E0B', tint: '#FFFBEB' },
  { primary: '#BE185D', secondary: '#F472B6', tint: '#FFF1F2' },
  { primary: '#0369A1', secondary: '#38BDF8', tint: '#F0F9FF' },
];

function stableHash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function deriveCodePrefix(domainId: string, domainName: string): string {
  const cleanWords = domainName
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (cleanWords.length >= 2) {
    const initials = cleanWords.map((w) => w[0]).join('').toUpperCase().slice(0, 4);
    if (initials.length >= 2) return initials;
  }
  const alpha = (domainId || domainName).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return (alpha.slice(0, 4) || 'VIR').padEnd(2, 'X');
}

export function getDomainThemePreset(
  domainId: string,
  domainName?: string
): DomainThemePreset {
  const cleanId = String(domainId || '').trim();
  const exact = PRESET_BY_ID.get(cleanId);
  if (exact) return exact;

  // Dynamic extensible fallback for ANY newly created admin domain (e.g., Robotics, Quantum, LegalTech)
  const resolvedName = String(domainName || cleanId || 'Specialized Engineering').trim();
  const hash = stableHash(cleanId || resolvedName);
  const palette = DYNAMIC_PALETTES[hash % DYNAMIC_PALETTES.length];
  const patternOpt = DOCUMENT_PATTERN_OPTIONS[hash % DOCUMENT_PATTERN_OPTIONS.length];
  const emblemOpt = DOCUMENT_EMBLEM_OPTIONS[hash % DOCUMENT_EMBLEM_OPTIONS.length];
  const codePrefix = deriveCodePrefix(cleanId, resolvedName);

  return {
    domainId: cleanId || resolvedName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    domainName: resolvedName,
    primaryColor: palette.primary,
    secondaryColor: palette.secondary,
    surfaceTint: palette.tint,
    patternStyle: patternOpt.value,
    emblemKey: emblemOpt.value,
    codePrefix,
    badgeText: `${resolvedName.toUpperCase().slice(0, 22)}`,
    roleTitle: `${resolvedName} Intern`,
    offerSubheadline: `Structured 5-Milestone Practical Delivery in ${resolvedName}`,
    offerIntro: `We are pleased to offer you an official virtual internship appointment with VirIntern in the ${resolvedName} specialization track.`,
    offerBody: `During this 1-month program, you will execute five progressive industry-aligned milestones in ${resolvedName}, audited through VirIntern rubric scoring and mentor verification.`,
    offerTerms: [
      `Complete all 5 progressive project milestones in ${resolvedName} within your cohort timeline.`,
      'Submit original deliverables, repositories, or documented artifacts for each milestone.',
      'Achieve at least 70/100 evaluation score per task to unlock subsequent stages.',
      'Completion & Appreciation Certificates unlock strictly upon 100% verified completion.',
    ],
    certSubheadline: `Verified Excellence & Practical Competence in ${resolvedName}`,
    certCitation: `has successfully completed all five verified project milestones demonstrating applied competence and delivery rigor in the`,
    certHonorsNote: `Awarded upon 100% verified milestone completion in ${resolvedName}.`,
  };
}

export function buildDefaultTemplateForDomain(
  domain: Pick<DomainItem, 'id' | 'name'>,
  documentType: DocumentTemplateType,
  nowIso = new Date().toISOString()
): DocumentTemplate {
  const preset = getDomainThemePreset(domain.id, domain.name);
  const templateId = `${domain.id}__${documentType}`;

  if (documentType === 'offer_letter') {
    return {
      id: templateId,
      domainId: domain.id,
      domainName: domain.name,
      documentType: 'offer_letter',
      version: 1,
      isActive: true,
      roleTitle: preset.roleTitle,
      headline: 'Official Letter of Internship Appointment',
      subheadline: preset.offerSubheadline,
      introText: preset.offerIntro,
      bodyText: preset.offerBody,
      termsOrCitation: 'Program Terms & Internship Covenants',
      termsList: [...preset.offerTerms],
      signatoryName: DEFAULT_SIGNATORY.signatoryName,
      signatoryTitle: DEFAULT_SIGNATORY.signatoryTitle,
      signatoryDepartment: DEFAULT_SIGNATORY.signatoryDepartment,
      theme: {
        primaryColor: preset.primaryColor,
        secondaryColor: preset.secondaryColor,
        surfaceTint: preset.surfaceTint,
        patternStyle: preset.patternStyle,
        emblemKey: preset.emblemKey,
        codePrefix: preset.codePrefix,
        badgeText: preset.badgeText,
      },
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  return {
    id: templateId,
    domainId: domain.id,
    domainName: domain.name,
    documentType: 'certificate',
    version: 1,
    isActive: true,
    roleTitle: preset.roleTitle,
    headline: 'Certificate of Internship Completion',
    subheadline: preset.certSubheadline,
    introText: 'This official credential proudly certifies that',
    bodyText: preset.certCitation,
    termsOrCitation: preset.certHonorsNote,
    termsList: [
      '100% completion across all 5 sequential domain milestones',
      'Minimum 70/100 rubric verification threshold upheld',
      'Digitally verifiable via VirIntern Public Verification Ledger',
    ],
    signatoryName: DEFAULT_SIGNATORY.signatoryName,
    signatoryTitle: DEFAULT_SIGNATORY.signatoryTitle,
    signatoryDepartment: DEFAULT_SIGNATORY.signatoryDepartment,
    theme: {
      primaryColor: preset.primaryColor,
      secondaryColor: preset.secondaryColor,
      surfaceTint: preset.surfaceTint,
      patternStyle: preset.patternStyle,
      emblemKey: preset.emblemKey,
      codePrefix: preset.codePrefix,
      badgeText: preset.badgeText,
    },
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function seedDefaultDocumentTemplates(
  domains: Array<Pick<DomainItem, 'id' | 'name'>>,
  nowIso = new Date().toISOString()
): DocumentTemplate[] {
  const templates: DocumentTemplate[] = [];
  for (const dom of domains) {
    templates.push(buildDefaultTemplateForDomain(dom, 'offer_letter', nowIso));
    templates.push(buildDefaultTemplateForDomain(dom, 'certificate', nowIso));
  }
  return templates;
}

export function getSafeThemeColor(color: unknown, fallback = '#0A66C2'): string {
  const raw = String(color || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : fallback;
}
