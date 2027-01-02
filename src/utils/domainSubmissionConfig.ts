/**
 * Domain-Specific Smart Submission Configuration, URL Validation & File Validation
 *
 * Covers all 15 VirIntern domain tracks (A–O) plus aliases for additional VirIntern
 * domains, assignment-level admin overrides, strict platform-specific URL validation,
 * and safe file extension/MIME/size checks.
 *
 * IMPORTANT: Validation never awards marks or approves a submission automatically.
 * All evaluations remain strictly manual by authorized administrators.
 */

export type SubmissionFieldKey =
  | 'github_repo'
  | 'live_url'
  | 'demo_video'
  | 'documentation_url'
  | 'screenshots'
  | 'apk_link'
  | 'project_report'
  | 'model_results_screenshots'
  | 'colab_notebook'
  | 'dataset_documentation'
  | 'dashboard_url'
  | 'visualization_screenshots'
  | 'dataset_source_url'
  | 'program_output_evidence'
  | 'source_code_archive'
  | 'figma_url'
  | 'portfolio_url'
  | 'prototype_url'
  | 'design_process_doc'
  | 'case_study_pdf'
  | 'design_files_or_portfolio'
  | 'design_preview_screenshots'
  | 'source_files'
  | 'project_explanation'
  | 'marketing_strategy_report'
  | 'marketing_work_evidence'
  | 'published_content_url'
  | 'analytics_screenshots'
  | 'campaign_presentation'
  | 'written_content_doc'
  | 'published_article_url'
  | 'research_references'
  | 'seo_analysis_report'
  | 'lab_project_evidence'
  | 'technical_report'
  | 'lab_result_screenshots'
  | 'methodology_doc'
  | 'additional_findings'
  | 'infra_config_files'
  | 'deployment_evidence'
  | 'architecture_diagram'
  | 'source_code'
  | 'circuit_diagram'
  | 'hardware_photos'
  | 'simulation_link'
  | 'business_plan'
  | 'presentation_pdf'
  | 'market_research_doc'
  | 'financial_model'
  | 'pitch_video';

export type UrlValidatorType =
  | 'github'
  | 'figma'
  | 'colab_or_notebook'
  | 'live_url'
  | 'video'
  | 'document'
  | 'portfolio'
  | 'archive'
  | 'image_url'
  | 'general_url';

export interface SubmissionFieldMeta {
  key: SubmissionFieldKey;
  label: string;
  shortLabel: string;
  inputKind: 'url' | 'file' | 'url_or_file';
  urlValidator?: UrlValidatorType;
  placeholder: string;
  helpText: string;
  acceptedExtensions?: string[];
  legacyField?: 'githubUrl' | 'projectUrl' | 'driveURL' | 'pdfUrl' | 'imageUrl';
}

export interface MandatoryOneOfGroup {
  id: string;
  label: string;
  fields: SubmissionFieldKey[];
}

export interface DomainSubmissionPreset {
  domainKey: string;
  displayName: string;
  mandatoryFields: SubmissionFieldKey[];
  mandatoryOneOfGroups?: MandatoryOneOfGroup[];
  optionalFields: SubmissionFieldKey[];
  acceptedUrlTypes: UrlValidatorType[];
  acceptedFileFormats: string[];
  maxFileSizeMb: number;
  allowFileUploads: boolean;
  safetyNotice?: string;
}

export interface AssignmentSubmissionConfig {
  id: string;
  assignmentId?: string;
  domainId: string;
  taskNumber?: number;
  title?: string;
  description?: string;
  mandatoryFields: SubmissionFieldKey[];
  mandatoryOneOfGroups?: MandatoryOneOfGroup[];
  optionalFields: SubmissionFieldKey[];
  acceptedUrlTypes: UrlValidatorType[];
  acceptedFileFormats: string[];
  maxFileSizeMb: number;
  allowFileUploads: boolean;
  submissionDeadline?: string;
  maxMarks: number;
  rubricCriteria?: Array<{ criterion: string; maxMarks: number }>;
  safetyNotice?: string;
  isCustomOverride?: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

export interface UploadedSubmissionFileMeta {
  fileId: string;
  fieldKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  downloadUrl: string;
  uploadedAt: string;
}

export const BLOCKED_UPLOAD_EXTENSIONS = new Set([
  '.exe', '.bat', '.cmd', '.sh', '.ps1', '.php', '.rb', '.jar',
  '.dll', '.so', '.msi', '.dmg', '.app', '.scr', '.com', '.vbs',
  '.js', '.mjs', '.cjs', '.html', '.htm', '.svg',
]);

export const DEFAULT_ACCEPTED_FILE_FORMATS = [
  '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.doc', '.docx',
  '.ppt', '.pptx', '.xls', '.xlsx', '.csv', '.txt', '.md', '.zip',
  '.ipynb', '.yaml', '.yml', '.json',
];

export const SUBMISSION_FIELD_CATALOG: Record<SubmissionFieldKey, SubmissionFieldMeta> = {
  github_repo: {
    key: 'github_repo',
    label: 'GitHub Repository URL',
    shortLabel: 'GitHub Repo',
    inputKind: 'url',
    urlValidator: 'github',
    placeholder: 'https://github.com/username/repository-name',
    helpText: 'Public GitHub repository link containing your source code and README.',
    legacyField: 'githubUrl',
  },
  live_url: {
    key: 'live_url',
    label: 'Live Deployed Website URL',
    shortLabel: 'Live Website',
    inputKind: 'url',
    urlValidator: 'live_url',
    placeholder: 'https://your-project.vercel.app',
    helpText: 'Publicly accessible deployed app/website URL (Vercel, Netlify, Render, etc.).',
    legacyField: 'projectUrl',
  },
  demo_video: {
    key: 'demo_video',
    label: 'Demo Video URL',
    shortLabel: 'Demo Video',
    inputKind: 'url',
    urlValidator: 'video',
    placeholder: 'https://youtu.be/... or https://www.loom.com/share/...',
    helpText: 'Short walkthrough video demonstrating working features.',
    legacyField: 'driveURL',
  },
  documentation_url: {
    key: 'documentation_url',
    label: 'Project Documentation URL',
    shortLabel: 'Documentation',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://docs.google.com/... or upload PDF/DOCX',
    helpText: 'Architecture, setup guide, API notes, or technical report.',
    acceptedExtensions: ['.pdf', '.doc', '.docx', '.md', '.txt'],
    legacyField: 'driveURL',
  },
  screenshots: {
    key: 'screenshots',
    label: 'Project Screenshots',
    shortLabel: 'Screenshots',
    inputKind: 'url_or_file',
    urlValidator: 'image_url',
    placeholder: 'https://drive.google.com/... or upload PNG/JPG',
    helpText: 'Clear screenshots of completed screens, features, or output.',
    acceptedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.pdf', '.zip'],
    legacyField: 'imageUrl',
  },
  apk_link: {
    key: 'apk_link',
    label: 'APK Download Link',
    shortLabel: 'APK Link',
    inputKind: 'url',
    urlValidator: 'general_url',
    placeholder: 'https://drive.google.com/... or GitHub Release link',
    helpText: 'Shareable Android APK download link (Google Drive / GitHub Releases).',
  },
  project_report: {
    key: 'project_report',
    label: 'Project Explanation / Implementation Report',
    shortLabel: 'Project Report',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://drive.google.com/... or upload PDF/DOCX',
    helpText: 'Report explaining approach, implementation details, and findings.',
    acceptedExtensions: ['.pdf', '.doc', '.docx', '.md', '.txt'],
    legacyField: 'pdfUrl',
  },
  model_results_screenshots: {
    key: 'model_results_screenshots',
    label: 'Model Results / Output Screenshots',
    shortLabel: 'Model Results',
    inputKind: 'url_or_file',
    urlValidator: 'image_url',
    placeholder: 'https://drive.google.com/... or upload PNG/JPG/PDF',
    helpText: 'Metrics, confusion matrix, training curves, or prediction outputs.',
    acceptedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.pdf'],
    legacyField: 'imageUrl',
  },
  colab_notebook: {
    key: 'colab_notebook',
    label: 'Jupyter Notebook / Google Colab URL',
    shortLabel: 'Colab / Notebook',
    inputKind: 'url_or_file',
    urlValidator: 'colab_or_notebook',
    placeholder: 'https://colab.research.google.com/drive/...',
    helpText: 'View-accessible Colab, Kaggle, nbviewer, or .ipynb notebook file.',
    acceptedExtensions: ['.ipynb', '.pdf'],
    legacyField: 'projectUrl',
  },
  dataset_documentation: {
    key: 'dataset_documentation',
    label: 'Dataset Documentation',
    shortLabel: 'Dataset Docs',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://drive.google.com/... or upload PDF/MD',
    helpText: 'Describe dataset source, schema, preprocessing, and license.',
    acceptedExtensions: ['.pdf', '.doc', '.docx', '.md', '.txt', '.csv'],
  },
  dashboard_url: {
    key: 'dashboard_url',
    label: 'Dashboard URL',
    shortLabel: 'Dashboard',
    inputKind: 'url',
    urlValidator: 'live_url',
    placeholder: 'https://app.powerbi.com/... or Streamlit / Tableau link',
    helpText: 'Link to interactive Power BI, Tableau, Looker, or Streamlit dashboard.',
    legacyField: 'projectUrl',
  },
  visualization_screenshots: {
    key: 'visualization_screenshots',
    label: 'Data Visualization Screenshots',
    shortLabel: 'Charts & Visuals',
    inputKind: 'url_or_file',
    urlValidator: 'image_url',
    placeholder: 'https://drive.google.com/... or upload PNG/JPG/PDF',
    helpText: 'Key charts, plots, and visual insights from your analysis.',
    acceptedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.pdf'],
  },
  dataset_source_url: {
    key: 'dataset_source_url',
    label: 'Dataset Source URL',
    shortLabel: 'Dataset Source',
    inputKind: 'url',
    urlValidator: 'general_url',
    placeholder: 'https://www.kaggle.com/datasets/... or UCI repository URL',
    helpText: 'Link to the original public dataset used for analysis.',
  },
  program_output_evidence: {
    key: 'program_output_evidence',
    label: 'Program Output Evidence',
    shortLabel: 'Output Evidence',
    inputKind: 'url_or_file',
    urlValidator: 'general_url',
    placeholder: 'https://drive.google.com/... or upload PNG/JPG/PDF/TXT',
    helpText: 'Screenshots, terminal logs, or video showing working program output.',
    acceptedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.pdf', '.txt'],
    legacyField: 'imageUrl',
  },
  source_code_archive: {
    key: 'source_code_archive',
    label: 'Source Code Archive / File',
    shortLabel: 'Source Archive',
    inputKind: 'url_or_file',
    urlValidator: 'archive',
    placeholder: 'https://drive.google.com/... or upload .zip',
    helpText: 'Compressed archive (.zip) containing source files and build instructions.',
    acceptedExtensions: ['.zip', '.c', '.cpp', '.h', '.txt', '.md'],
  },
  figma_url: {
    key: 'figma_url',
    label: 'Figma Project URL',
    shortLabel: 'Figma Project',
    inputKind: 'url',
    urlValidator: 'figma',
    placeholder: 'https://www.figma.com/design/...',
    helpText: 'Ensure link sharing is set to "Anyone with the link can view".',
    legacyField: 'projectUrl',
  },
  portfolio_url: {
    key: 'portfolio_url',
    label: 'Design Portfolio URL',
    shortLabel: 'Portfolio URL',
    inputKind: 'url',
    urlValidator: 'portfolio',
    placeholder: 'https://www.behance.net/... or https://dribbble.com/...',
    helpText: 'Accessible link to your portfolio, Behance, Dribbble, or personal site.',
    legacyField: 'projectUrl',
  },
  prototype_url: {
    key: 'prototype_url',
    label: 'Prototype Demonstration URL',
    shortLabel: 'Prototype Demo',
    inputKind: 'url',
    urlValidator: 'general_url',
    placeholder: 'https://www.figma.com/proto/... or Loom demo link',
    helpText: 'Interactive clickable prototype or walkthrough recording.',
  },
  design_process_doc: {
    key: 'design_process_doc',
    label: 'Design Process Documentation',
    shortLabel: 'Design Process',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://docs.google.com/... or upload PDF/DOCX',
    helpText: 'Wireframes, user flows, research findings, and iteration notes.',
    acceptedExtensions: ['.pdf', '.doc', '.docx', '.pptx', '.md'],
  },
  case_study_pdf: {
    key: 'case_study_pdf',
    label: 'Case Study PDF',
    shortLabel: 'Case Study PDF',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://drive.google.com/... or upload PDF',
    helpText: 'Complete UX/UI case study presentation in PDF format.',
    acceptedExtensions: ['.pdf', '.pptx'],
    legacyField: 'pdfUrl',
  },
  design_files_or_portfolio: {
    key: 'design_files_or_portfolio',
    label: 'Completed Design Files / Portfolio URL',
    shortLabel: 'Design Files',
    inputKind: 'url_or_file',
    urlValidator: 'portfolio',
    placeholder: 'https://www.behance.net/... or Drive link / upload PDF/ZIP',
    helpText: 'Portfolio URL, cloud folder, or exported PDF/ZIP of final designs.',
    acceptedExtensions: ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.zip'],
    legacyField: 'projectUrl',
  },
  design_preview_screenshots: {
    key: 'design_preview_screenshots',
    label: 'Design Preview Screenshots',
    shortLabel: 'Preview Images',
    inputKind: 'url_or_file',
    urlValidator: 'image_url',
    placeholder: 'https://drive.google.com/... or upload PNG/JPG/WEBP',
    helpText: 'High-resolution visual previews or mockups of completed designs.',
    acceptedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.pdf'],
    legacyField: 'imageUrl',
  },
  source_files: {
    key: 'source_files',
    label: 'Source Files',
    shortLabel: 'Source Files',
    inputKind: 'url_or_file',
    urlValidator: 'archive',
    placeholder: 'https://drive.google.com/... or upload .zip',
    helpText: 'Editable source assets archive or Google Drive folder link.',
    acceptedExtensions: ['.zip', '.pdf'],
  },
  project_explanation: {
    key: 'project_explanation',
    label: 'Project Explanation / Notes Document',
    shortLabel: 'Explanation Doc',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://docs.google.com/... or upload PDF/DOCX',
    helpText: 'Brief explanation of concept, tools used, and design/code decisions.',
    acceptedExtensions: ['.pdf', '.doc', '.docx', '.md', '.txt'],
  },
  marketing_strategy_report: {
    key: 'marketing_strategy_report',
    label: 'Campaign / Marketing Strategy Report',
    shortLabel: 'Strategy Report',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://docs.google.com/... or upload PDF/DOCX/PPTX',
    helpText: 'Strategy plan, target audience, channel mix, KPIs, and budget notes.',
    acceptedExtensions: ['.pdf', '.doc', '.docx', '.pptx'],
    legacyField: 'pdfUrl',
  },
  marketing_work_evidence: {
    key: 'marketing_work_evidence',
    label: 'Evidence of Completed Marketing Work',
    shortLabel: 'Work Evidence',
    inputKind: 'url_or_file',
    urlValidator: 'general_url',
    placeholder: 'https://drive.google.com/... or upload PDF/PNG/JPG',
    helpText: 'Campaign creatives, ad drafts, SEO audit sheets, or live screenshots.',
    acceptedExtensions: ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.xlsx', '.csv', '.zip'],
    legacyField: 'driveURL',
  },
  published_content_url: {
    key: 'published_content_url',
    label: 'Published Content URL',
    shortLabel: 'Published Content',
    inputKind: 'url',
    urlValidator: 'general_url',
    placeholder: 'https://medium.com/... or live campaign URL',
    helpText: 'Link to live blog, social campaign post, or landing page.',
  },
  analytics_screenshots: {
    key: 'analytics_screenshots',
    label: 'Analytics Screenshots',
    shortLabel: 'Analytics Proof',
    inputKind: 'url_or_file',
    urlValidator: 'image_url',
    placeholder: 'https://drive.google.com/... or upload PNG/JPG/PDF',
    helpText: 'Reach, engagement, conversion, or Search Console metric captures.',
    acceptedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.pdf'],
  },
  campaign_presentation: {
    key: 'campaign_presentation',
    label: 'Campaign Presentation',
    shortLabel: 'Presentation',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://docs.google.com/presentation/... or upload PDF/PPTX',
    helpText: 'Executive slide deck summarizing campaign execution and outcomes.',
    acceptedExtensions: ['.pdf', '.pptx'],
  },
  written_content_doc: {
    key: 'written_content_doc',
    label: 'Written Content Document URL / File',
    shortLabel: 'Content Doc',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://docs.google.com/document/... or upload PDF/DOCX',
    helpText: 'Google Docs, Notion, PDF, or DOCX containing your completed article/copy.',
    acceptedExtensions: ['.pdf', '.doc', '.docx', '.md', '.txt'],
    legacyField: 'driveURL',
  },
  published_article_url: {
    key: 'published_article_url',
    label: 'Published Article URL',
    shortLabel: 'Published Article',
    inputKind: 'url',
    urlValidator: 'general_url',
    placeholder: 'https://medium.com/@you/... or https://dev.to/...',
    helpText: 'Direct public URL to your published article or blog post.',
    legacyField: 'projectUrl',
  },
  research_references: {
    key: 'research_references',
    label: 'Research References',
    shortLabel: 'References',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://docs.google.com/... or upload PDF/DOCX/TXT',
    helpText: 'Sources, citations, keyword sheets, or research links.',
    acceptedExtensions: ['.pdf', '.doc', '.docx', '.txt', '.md'],
  },
  seo_analysis_report: {
    key: 'seo_analysis_report',
    label: 'SEO Analysis Report',
    shortLabel: 'SEO Report',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://docs.google.com/... or upload PDF/XLSX/CSV',
    helpText: 'Keyword intent, meta tags, readability, and on-page SEO checklist.',
    acceptedExtensions: ['.pdf', '.doc', '.docx', '.xlsx', '.csv'],
  },
  lab_project_evidence: {
    key: 'lab_project_evidence',
    label: 'Authorized Lab Project Evidence',
    shortLabel: 'Lab Evidence',
    inputKind: 'url_or_file',
    urlValidator: 'general_url',
    placeholder: 'https://drive.google.com/... or upload PDF/ZIP/PNG',
    helpText: 'Authorized sandbox/lab write-up only (TryHackMe, HTB Academy, local VM).',
    acceptedExtensions: ['.pdf', '.zip', '.png', '.jpg', '.jpeg', '.txt', '.md'],
    legacyField: 'driveURL',
  },
  technical_report: {
    key: 'technical_report',
    label: 'Technical Report',
    shortLabel: 'Technical Report',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://drive.google.com/... or upload PDF/DOCX',
    helpText: 'Structured findings, risk rating, defensive mitigations, and summary.',
    acceptedExtensions: ['.pdf', '.doc', '.docx', '.md'],
    legacyField: 'pdfUrl',
  },
  lab_result_screenshots: {
    key: 'lab_result_screenshots',
    label: 'Screenshots of Permitted Lab Results',
    shortLabel: 'Lab Screenshots',
    inputKind: 'url_or_file',
    urlValidator: 'image_url',
    placeholder: 'https://drive.google.com/... or upload PNG/JPG/PDF',
    helpText: 'Redacted screenshots from permitted educational labs only.',
    acceptedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.pdf'],
    legacyField: 'imageUrl',
  },
  methodology_doc: {
    key: 'methodology_doc',
    label: 'Methodology Document',
    shortLabel: 'Methodology',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://docs.google.com/... or upload PDF/DOCX/MD',
    helpText: 'Step-by-step defensive assessment workflow and scope.',
    acceptedExtensions: ['.pdf', '.doc', '.docx', '.md', '.txt'],
  },
  additional_findings: {
    key: 'additional_findings',
    label: 'Additional Findings / Hardening Notes',
    shortLabel: 'Additional Findings',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://docs.google.com/... or upload PDF/MD',
    helpText: 'Optional remediation checklist or extra educational observations.',
    acceptedExtensions: ['.pdf', '.doc', '.docx', '.md', '.txt'],
  },
  infra_config_files: {
    key: 'infra_config_files',
    label: 'Infrastructure Configuration Files',
    shortLabel: 'Infra Configs',
    inputKind: 'url_or_file',
    urlValidator: 'archive',
    placeholder: 'https://drive.google.com/... or upload .zip/.yaml/.json',
    helpText: 'Terraform, Dockerfile, Kubernetes YAML, or CloudFormation configs (no secrets!).',
    acceptedExtensions: ['.zip', '.yaml', '.yml', '.json', '.txt', '.md'],
  },
  deployment_evidence: {
    key: 'deployment_evidence',
    label: 'Deployment Evidence',
    shortLabel: 'Deployment Proof',
    inputKind: 'url_or_file',
    urlValidator: 'general_url',
    placeholder: 'https://drive.google.com/... or upload PNG/JPG/PDF',
    helpText: 'Screenshots of pipeline runs, container status, or cloud console deployment.',
    acceptedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.pdf', '.txt'],
    legacyField: 'imageUrl',
  },
  architecture_diagram: {
    key: 'architecture_diagram',
    label: 'Architecture Diagram',
    shortLabel: 'Architecture Diagram',
    inputKind: 'url_or_file',
    urlValidator: 'image_url',
    placeholder: 'https://drive.google.com/... or upload PNG/JPG/PDF',
    helpText: 'High-level diagram showing services, networking, and data flow.',
    acceptedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.pdf'],
  },
  source_code: {
    key: 'source_code',
    label: 'Source Code Archive / Link',
    shortLabel: 'Source Code',
    inputKind: 'url_or_file',
    urlValidator: 'archive',
    placeholder: 'https://drive.google.com/... or upload .zip/.ino/.txt',
    helpText: 'Firmware or source code files (Arduino/ESP32/MicroPython).',
    acceptedExtensions: ['.zip', '.txt', '.md', '.json'],
  },
  circuit_diagram: {
    key: 'circuit_diagram',
    label: 'Circuit Diagram',
    shortLabel: 'Circuit Diagram',
    inputKind: 'url_or_file',
    urlValidator: 'image_url',
    placeholder: 'https://drive.google.com/... or upload PNG/JPG/PDF',
    helpText: 'Schematic or wiring diagram (Fritzing, KiCad, Tinkercad export).',
    acceptedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.pdf'],
  },
  hardware_photos: {
    key: 'hardware_photos',
    label: 'Hardware Photographs',
    shortLabel: 'Hardware Photos',
    inputKind: 'url_or_file',
    urlValidator: 'image_url',
    placeholder: 'https://drive.google.com/... or upload PNG/JPG/ZIP',
    helpText: 'Photos of your assembled breadboard or prototype hardware.',
    acceptedExtensions: ['.png', '.jpg', '.jpeg', '.webp', '.zip', '.pdf'],
  },
  simulation_link: {
    key: 'simulation_link',
    label: 'Simulation Link',
    shortLabel: 'Simulation URL',
    inputKind: 'url',
    urlValidator: 'general_url',
    placeholder: 'https://wokwi.com/projects/... or https://www.tinkercad.com/...',
    helpText: 'Wokwi, Tinkercad, Proteus, or cloud simulation link.',
  },
  business_plan: {
    key: 'business_plan',
    label: 'Business Plan / Project Proposal',
    shortLabel: 'Business Plan',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://docs.google.com/... or upload PDF/DOCX',
    helpText: 'Lean Canvas, problem-solution fit, strategy, and execution roadmap.',
    acceptedExtensions: ['.pdf', '.doc', '.docx'],
    legacyField: 'pdfUrl',
  },
  presentation_pdf: {
    key: 'presentation_pdf',
    label: 'Presentation PDF / Pitch Deck',
    shortLabel: 'Presentation PDF',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://drive.google.com/... or upload PDF/PPTX',
    helpText: 'Investor or stakeholder pitch deck exported as PDF/PPTX.',
    acceptedExtensions: ['.pdf', '.pptx'],
    legacyField: 'driveURL',
  },
  market_research_doc: {
    key: 'market_research_doc',
    label: 'Market Research Document',
    shortLabel: 'Market Research',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://docs.google.com/... or upload PDF/DOCX/XLSX',
    helpText: 'TAM/SAM/SOM, competitor analysis, survey insights, or citations.',
    acceptedExtensions: ['.pdf', '.doc', '.docx', '.xlsx', '.csv'],
  },
  financial_model: {
    key: 'financial_model',
    label: 'Financial Model',
    shortLabel: 'Financial Model',
    inputKind: 'url_or_file',
    urlValidator: 'document',
    placeholder: 'https://docs.google.com/spreadsheets/... or upload XLSX/CSV/PDF',
    helpText: 'Unit economics, pricing, revenue forecast, and burn rate sheet.',
    acceptedExtensions: ['.xlsx', '.csv', '.pdf'],
  },
  pitch_video: {
    key: 'pitch_video',
    label: 'Pitch Video URL',
    shortLabel: 'Pitch Video',
    inputKind: 'url',
    urlValidator: 'video',
    placeholder: 'https://youtu.be/... or https://www.loom.com/share/...',
    helpText: '2–5 minute recorded pitch walking through your business proposal.',
  },
};

/**
 * Exact A–O Domain-Specific Submission Presets requested for VirIntern.
 */
export const DOMAIN_SUBMISSION_PRESETS: Record<string, DomainSubmissionPreset> = {
  'web-dev': {
    domainKey: 'web-dev',
    displayName: 'Web Development',
    mandatoryFields: ['github_repo', 'live_url'],
    optionalFields: ['demo_video', 'documentation_url', 'screenshots'],
    acceptedUrlTypes: ['github', 'live_url', 'video', 'document', 'image_url'],
    acceptedFileFormats: ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.doc', '.docx'],
    maxFileSizeMb: 5,
    allowFileUploads: true,
  },
  'app-dev': {
    domainKey: 'app-dev',
    displayName: 'App Development',
    mandatoryFields: ['github_repo', 'demo_video'],
    optionalFields: ['apk_link', 'screenshots', 'documentation_url'],
    acceptedUrlTypes: ['github', 'video', 'general_url', 'image_url', 'document'],
    acceptedFileFormats: ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.doc', '.docx', '.zip'],
    maxFileSizeMb: 5,
    allowFileUploads: true,
  },
  'ai-ml': {
    domainKey: 'ai-ml',
    displayName: 'Artificial Intelligence & Machine Learning',
    mandatoryFields: ['github_repo', 'project_report', 'model_results_screenshots'],
    optionalFields: ['live_url', 'colab_notebook', 'demo_video', 'dataset_documentation'],
    acceptedUrlTypes: ['github', 'document', 'image_url', 'live_url', 'colab_or_notebook', 'video'],
    acceptedFileFormats: ['.pdf', '.doc', '.docx', '.png', '.jpg', '.jpeg', '.webp', '.ipynb', '.md'],
    maxFileSizeMb: 5,
    allowFileUploads: true,
  },
  'data-science': {
    domainKey: 'data-science',
    displayName: 'Data Science',
    mandatoryFields: ['colab_notebook', 'project_report'],
    optionalFields: ['github_repo', 'dashboard_url', 'visualization_screenshots', 'dataset_source_url'],
    acceptedUrlTypes: ['colab_or_notebook', 'document', 'github', 'live_url', 'image_url', 'general_url'],
    acceptedFileFormats: ['.ipynb', '.pdf', '.doc', '.docx', '.png', '.jpg', '.jpeg', '.webp', '.csv', '.xlsx'],
    maxFileSizeMb: 5,
    allowFileUploads: true,
  },
  'python-dev': {
    domainKey: 'python-dev',
    displayName: 'Python Programming',
    mandatoryFields: ['program_output_evidence'],
    mandatoryOneOfGroups: [
      {
        id: 'python_code',
        label: 'GitHub Repository URL OR Google Colab Notebook URL',
        fields: ['github_repo', 'colab_notebook'],
      },
    ],
    optionalFields: ['documentation_url', 'demo_video'],
    acceptedUrlTypes: ['github', 'colab_or_notebook', 'general_url', 'document', 'video'],
    acceptedFileFormats: ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.txt', '.md', '.ipynb', '.doc', '.docx'],
    maxFileSizeMb: 5,
    allowFileUploads: true,
  },
  'java-dev': {
    domainKey: 'java-dev',
    displayName: 'Java Programming',
    mandatoryFields: ['github_repo', 'program_output_evidence'],
    optionalFields: ['documentation_url', 'demo_video'],
    acceptedUrlTypes: ['github', 'general_url', 'document', 'video'],
    acceptedFileFormats: ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.txt', '.md', '.doc', '.docx'],
    maxFileSizeMb: 5,
    allowFileUploads: true,
  },
  'c-cpp': {
    domainKey: 'c-cpp',
    displayName: 'C/C++ Programming',
    mandatoryFields: ['program_output_evidence'],
    mandatoryOneOfGroups: [
      {
        id: 'ccpp_source',
        label: 'GitHub Repository URL OR Source Code Archive',
        fields: ['github_repo', 'source_code_archive'],
      },
    ],
    optionalFields: ['documentation_url', 'demo_video'],
    acceptedUrlTypes: ['github', 'archive', 'general_url', 'document', 'video'],
    acceptedFileFormats: ['.zip', '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.txt', '.md', '.doc', '.docx'],
    maxFileSizeMb: 5,
    allowFileUploads: true,
  },
  'ui-ux': {
    domainKey: 'ui-ux',
    displayName: 'UI/UX Design',
    mandatoryFields: ['screenshots'],
    mandatoryOneOfGroups: [
      {
        id: 'uiux_design',
        label: 'Figma Project URL OR Accessible Design Portfolio URL',
        fields: ['figma_url', 'portfolio_url'],
      },
    ],
    optionalFields: ['prototype_url', 'design_process_doc', 'case_study_pdf'],
    acceptedUrlTypes: ['figma', 'portfolio', 'image_url', 'general_url', 'document'],
    acceptedFileFormats: ['.png', '.jpg', '.jpeg', '.webp', '.pdf', '.doc', '.docx', '.pptx'],
    maxFileSizeMb: 5,
    allowFileUploads: true,
  },
  'graphic-design': {
    domainKey: 'graphic-design',
    displayName: 'Graphic Design',
    mandatoryFields: ['design_files_or_portfolio', 'design_preview_screenshots'],
    optionalFields: ['source_files', 'project_explanation', 'design_process_doc'],
    acceptedUrlTypes: ['portfolio', 'image_url', 'archive', 'document'],
    acceptedFileFormats: ['.png', '.jpg', '.jpeg', '.webp', '.pdf', '.zip', '.doc', '.docx'],
    maxFileSizeMb: 5,
    allowFileUploads: true,
  },
  'digital-marketing': {
    domainKey: 'digital-marketing',
    displayName: 'Digital Marketing',
    mandatoryFields: ['marketing_strategy_report', 'marketing_work_evidence'],
    optionalFields: ['published_content_url', 'analytics_screenshots', 'campaign_presentation'],
    acceptedUrlTypes: ['document', 'general_url', 'image_url'],
    acceptedFileFormats: ['.pdf', '.doc', '.docx', '.pptx', '.xlsx', '.csv', '.png', '.jpg', '.jpeg', '.webp'],
    maxFileSizeMb: 5,
    allowFileUploads: true,
  },
  'content-writing': {
    domainKey: 'content-writing',
    displayName: 'Content Writing',
    mandatoryFields: [],
    mandatoryOneOfGroups: [
      {
        id: 'content_deliverable',
        label: 'Written Content Document OR Published Article URL',
        fields: ['written_content_doc', 'published_article_url'],
      },
    ],
    optionalFields: ['portfolio_url', 'research_references', 'seo_analysis_report'],
    acceptedUrlTypes: ['document', 'general_url', 'portfolio'],
    acceptedFileFormats: ['.pdf', '.doc', '.docx', '.md', '.txt', '.xlsx', '.csv'],
    maxFileSizeMb: 5,
    allowFileUploads: true,
  },
  cybersecurity: {
    domainKey: 'cybersecurity',
    displayName: 'Cybersecurity',
    mandatoryFields: ['technical_report', 'lab_result_screenshots'],
    mandatoryOneOfGroups: [
      {
        id: 'cyber_source',
        label: 'GitHub Repository OR Authorized Lab Project Evidence',
        fields: ['github_repo', 'lab_project_evidence'],
      },
    ],
    optionalFields: ['demo_video', 'methodology_doc', 'additional_findings'],
    acceptedUrlTypes: ['github', 'general_url', 'document', 'image_url', 'video'],
    acceptedFileFormats: ['.pdf', '.doc', '.docx', '.png', '.jpg', '.jpeg', '.webp', '.txt', '.md', '.zip'],
    maxFileSizeMb: 5,
    allowFileUploads: true,
    safetyNotice:
      'Safety Policy: Never submit passwords, API keys, credentials, unauthorized access attempts, or real-world exploitation evidence. Use only authorized educational labs and local sandboxes.',
  },
  'cloud-computing': {
    domainKey: 'cloud-computing',
    displayName: 'Cloud Computing',
    mandatoryFields: ['deployment_evidence'],
    mandatoryOneOfGroups: [
      {
        id: 'cloud_source',
        label: 'GitHub Repository OR Infrastructure Configuration Files',
        fields: ['github_repo', 'infra_config_files'],
      },
    ],
    optionalFields: ['live_url', 'architecture_diagram', 'demo_video', 'documentation_url'],
    acceptedUrlTypes: ['github', 'archive', 'general_url', 'live_url', 'image_url', 'video', 'document'],
    acceptedFileFormats: ['.zip', '.yaml', '.yml', '.json', '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.md', '.txt'],
    maxFileSizeMb: 5,
    allowFileUploads: true,
  },
  iot: {
    domainKey: 'iot',
    displayName: 'Internet of Things (IoT)',
    mandatoryFields: ['demo_video'],
    mandatoryOneOfGroups: [
      {
        id: 'iot_source',
        label: 'GitHub Repository OR Source Code',
        fields: ['github_repo', 'source_code'],
      },
    ],
    optionalFields: ['circuit_diagram', 'hardware_photos', 'simulation_link', 'documentation_url'],
    acceptedUrlTypes: ['github', 'archive', 'video', 'image_url', 'general_url', 'document'],
    acceptedFileFormats: ['.zip', '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.txt', '.md', '.doc', '.docx'],
    maxFileSizeMb: 5,
    allowFileUploads: true,
  },
  entrepreneurship: {
    domainKey: 'entrepreneurship',
    displayName: 'Business & Entrepreneurship',
    mandatoryFields: ['business_plan', 'presentation_pdf'],
    optionalFields: ['prototype_url', 'market_research_doc', 'financial_model', 'pitch_video'],
    acceptedUrlTypes: ['document', 'general_url', 'video'],
    acceptedFileFormats: ['.pdf', '.doc', '.docx', '.pptx', '.xlsx', '.csv'],
    maxFileSizeMb: 5,
    allowFileUploads: true,
  },
};

/** Maps existing VirIntern domain IDs / slugs / names to the 15 canonical A–O presets. */
const DOMAIN_ALIAS_MAP: Record<string, string> = {
  'web-dev': 'web-dev',
  'web-development': 'web-dev',
  'app-dev': 'app-dev',
  'app-development': 'app-dev',
  'mobile-dev': 'app-dev',
  'ai-ml': 'ai-ml',
  'artificial-intelligence': 'ai-ml',
  'machine-learning': 'ai-ml',
  'data-science': 'data-science',
  'data-analytics': 'data-science',
  'python-dev': 'python-dev',
  'python-programming': 'python-dev',
  python: 'python-dev',
  'java-dev': 'java-dev',
  'java-development': 'java-dev',
  'java-programming': 'java-dev',
  java: 'java-dev',
  'c-cpp': 'c-cpp',
  'c-programming': 'c-cpp',
  'cpp-programming': 'c-cpp',
  'software-engineering': 'web-dev',
  'database-management': 'data-science',
  'blockchain-dev': 'web-dev',
  'ui-ux': 'ui-ux',
  'ui-ux-design': 'ui-ux',
  'graphic-design': 'graphic-design',
  'digital-marketing': 'digital-marketing',
  'content-writing': 'content-writing',
  'content-creation': 'content-writing',
  cybersecurity: 'cybersecurity',
  'cloud-computing': 'cloud-computing',
  iot: 'iot',
  'internet-of-things': 'iot',
  'ece-engineering': 'iot',
  entrepreneurship: 'entrepreneurship',
  'business-analytics': 'entrepreneurship',
  fintech: 'entrepreneurship',
  'hr-management': 'entrepreneurship',
};

export function resolveDomainPresetKey(domainId?: string, domainName?: string): string {
  const cleanId = String(domainId || '').trim().toLowerCase();
  if (cleanId && DOMAIN_ALIAS_MAP[cleanId]) return DOMAIN_ALIAS_MAP[cleanId];
  if (cleanId && DOMAIN_SUBMISSION_PRESETS[cleanId]) return cleanId;

  const lowerName = String(domainName || '').trim().toLowerCase();
  if (lowerName.includes('web')) return 'web-dev';
  if (lowerName.includes('app') || lowerName.includes('mobile') || lowerName.includes('android') || lowerName.includes('flutter')) return 'app-dev';
  if (lowerName.includes('artificial intelligence') || lowerName.includes('machine learning') || lowerName.includes('ai')) return 'ai-ml';
  if (lowerName.includes('data science') || lowerName.includes('data analytics') || lowerName.includes('database')) return 'data-science';
  if (lowerName.includes('python')) return 'python-dev';
  if (lowerName.includes('java')) return 'java-dev';
  if (lowerName.includes('c/c++') || lowerName.includes('c++') || lowerName.includes('embedded')) return 'c-cpp';
  if (lowerName.includes('ui/ux') || lowerName.includes('ui ux') || lowerName.includes('product design')) return 'ui-ux';
  if (lowerName.includes('graphic')) return 'graphic-design';
  if (lowerName.includes('marketing') || lowerName.includes('seo')) return 'digital-marketing';
  if (lowerName.includes('content')) return 'content-writing';
  if (lowerName.includes('cyber') || lowerName.includes('security')) return 'cybersecurity';
  if (lowerName.includes('cloud') || lowerName.includes('devops')) return 'cloud-computing';
  if (lowerName.includes('iot') || lowerName.includes('internet of things') || lowerName.includes('electronics')) return 'iot';
  if (lowerName.includes('business') || lowerName.includes('entrepreneur') || lowerName.includes('finance') || lowerName.includes('hr')) return 'entrepreneurship';

  return 'web-dev';
}

export function getDomainSubmissionPreset(
  domainId?: string,
  domainName?: string
): DomainSubmissionPreset {
  const key = resolveDomainPresetKey(domainId, domainName);
  return DOMAIN_SUBMISSION_PRESETS[key] || DOMAIN_SUBMISSION_PRESETS['web-dev'];
}

export function buildConfigId(domainId: string, taskNumber?: number, assignmentId?: string): string {
  if (assignmentId && String(assignmentId).trim()) {
    return String(assignmentId).trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  }
  const cleanDomain = String(domainId || 'general').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 60);
  return taskNumber ? `${cleanDomain}_t${Number(taskNumber)}` : `${cleanDomain}_default`;
}

/**
 * Merges a domain default preset with any admin-saved assignment-level customization.
 * Only fields listed in the resolved mandatory/optional/oneOf lists appear to students.
 */
export function resolveAssignmentSubmissionConfig(
  domainId: string,
  domainName?: string,
  taskNumber?: number,
  customOverride?: Partial<AssignmentSubmissionConfig> | null
): AssignmentSubmissionConfig {
  const preset = getDomainSubmissionPreset(domainId, domainName);
  const id = buildConfigId(domainId, taskNumber, customOverride?.assignmentId);

  if (!customOverride) {
    return {
      id,
      domainId,
      taskNumber,
      mandatoryFields: [...preset.mandatoryFields],
      mandatoryOneOfGroups: preset.mandatoryOneOfGroups?.map((g) => ({ ...g, fields: [...g.fields] })) || [],
      optionalFields: [...preset.optionalFields],
      acceptedUrlTypes: [...preset.acceptedUrlTypes],
      acceptedFileFormats: [...preset.acceptedFileFormats],
      maxFileSizeMb: preset.maxFileSizeMb,
      allowFileUploads: preset.allowFileUploads,
      maxMarks: 100,
      safetyNotice: preset.safetyNotice,
      isCustomOverride: false,
    };
  }

  const validKeys = new Set(Object.keys(SUBMISSION_FIELD_CATALOG) as SubmissionFieldKey[]);
  const mandatoryFields = Array.isArray(customOverride.mandatoryFields)
    ? customOverride.mandatoryFields.filter((k): k is SubmissionFieldKey => validKeys.has(k))
    : [...preset.mandatoryFields];
  const mandatorySet = new Set(mandatoryFields);

  const mandatoryOneOfGroups = Array.isArray(customOverride.mandatoryOneOfGroups)
    ? customOverride.mandatoryOneOfGroups
        .map((g) => ({
          id: String(g.id || 'group'),
          label: String(g.label || 'Provide at least one'),
          fields: Array.isArray(g.fields)
            ? g.fields.filter((k): k is SubmissionFieldKey => validKeys.has(k))
            : [],
        }))
        .filter((g) => g.fields.length >= 2)
    : [];

  const groupFieldSet = new Set<SubmissionFieldKey>();
  mandatoryOneOfGroups.forEach((g) => g.fields.forEach((f) => groupFieldSet.add(f)));

  const optionalFields = Array.isArray(customOverride.optionalFields)
    ? customOverride.optionalFields.filter(
        (k): k is SubmissionFieldKey =>
          validKeys.has(k) && !mandatorySet.has(k) && !groupFieldSet.has(k)
      )
    : [...preset.optionalFields].filter((k) => !mandatorySet.has(k) && !groupFieldSet.has(k));

  const safeFormats = Array.isArray(customOverride.acceptedFileFormats)
    ? customOverride.acceptedFileFormats
        .map((e) => (e.startsWith('.') ? e.toLowerCase().trim() : `.${e.toLowerCase().trim()}`))
        .filter((e) => /^\.[a-z0-9]{1,10}$/.test(e) && !BLOCKED_UPLOAD_EXTENSIONS.has(e))
    : [...preset.acceptedFileFormats];

  const maxFileSizeMb = Math.min(
    10,
    Math.max(1, Number(customOverride.maxFileSizeMb || preset.maxFileSizeMb || 5))
  );

  return {
    id: customOverride.id || id,
    assignmentId: customOverride.assignmentId,
    domainId,
    taskNumber: customOverride.taskNumber ?? taskNumber,
    title: customOverride.title,
    description: customOverride.description,
    mandatoryFields,
    mandatoryOneOfGroups,
    optionalFields,
    acceptedUrlTypes: Array.isArray(customOverride.acceptedUrlTypes)
      ? customOverride.acceptedUrlTypes
      : [...preset.acceptedUrlTypes],
    acceptedFileFormats: safeFormats.length > 0 ? safeFormats : [...preset.acceptedFileFormats],
    maxFileSizeMb,
    allowFileUploads:
      typeof customOverride.allowFileUploads === 'boolean'
        ? customOverride.allowFileUploads
        : preset.allowFileUploads,
    submissionDeadline: customOverride.submissionDeadline,
    maxMarks:
      Number.isFinite(Number(customOverride.maxMarks)) && Number(customOverride.maxMarks) > 0
        ? Math.min(1000, Number(customOverride.maxMarks))
        : 100,
    rubricCriteria: Array.isArray(customOverride.rubricCriteria)
      ? customOverride.rubricCriteria
      : undefined,
    safetyNotice: customOverride.safetyNotice ?? preset.safetyNotice,
    isCustomOverride: true,
    updatedAt: customOverride.updatedAt,
    updatedBy: customOverride.updatedBy,
  };
}

/** Private / loopback / link-local hostname check (prevents SSRF and local URLs). */
export function isPrivateOrLocalHostname(hostname: string): boolean {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local') || h.endsWith('.internal')) {
    return true;
  }
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a >= 224) return true;
  }
  return false;
}

export interface SubmissionUrlCheck {
  valid: boolean;
  normalizedUrl?: string;
  error?: string;
}

/**
 * Strict domain-appropriate URL validator.
 * Rejects malformed URLs, unsafe protocols, embedded credentials, private hosts,
 * and wrong-platform links (e.g. non-GitHub URL in GitHub Repo field).
 * NOTE: A passing URL check NEVER awards marks or marks a submission approved.
 */
export function validateSubmissionFieldUrl(
  fieldKey: SubmissionFieldKey,
  rawUrl: string
): SubmissionUrlCheck {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return { valid: true, normalizedUrl: '' };
  if (trimmed.length > 1024) {
    return { valid: false, error: 'URL must be 1024 characters or fewer.' };
  }
  if (/^\s*(javascript|data|vbscript|file|ftp|blob):/i.test(trimmed)) {
    return { valid: false, error: 'Only public http:// or https:// links are allowed.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Please enter a complete URL starting with https://.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, error: 'URL must start with https:// or http://.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: 'URLs must not contain embedded credentials.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (!host.includes('.') || isPrivateOrLocalHostname(host)) {
    return { valid: false, error: 'Please enter a valid public web URL (localhost/private IPs are not accepted).' };
  }

  const validator = SUBMISSION_FIELD_CATALOG[fieldKey]?.urlValidator || 'general_url';
  const pathname = parsed.pathname.replace(/\/+$/, '');

  switch (validator) {
    case 'github': {
      if (host !== 'github.com' && host !== 'www.github.com') {
        return {
          valid: false,
          error: 'Please enter a valid GitHub repository URL (e.g. https://github.com/username/project).',
        };
      }
      const segs = pathname.split('/').filter(Boolean);
      if (segs.length < 2) {
        return {
          valid: false,
          error: 'Link directly to a repository (https://github.com/username/repo-name), not just your profile.',
        };
      }
      return { valid: true, normalizedUrl: parsed.toString() };
    }
    case 'figma': {
      const isFigma = host === 'figma.com' || host.endsWith('.figma.com');
      if (!isFigma) {
        return {
          valid: false,
          error: 'Please enter a valid Figma URL (e.g. https://www.figma.com/design/... or /proto/...).',
        };
      }
      if (!/^\/(file|design|proto|board|deck|slides|community)\/[^/]+/i.test(pathname)) {
        return {
          valid: false,
          error: 'Link directly to a Figma file, design, or prototype (/design/..., /file/..., or /proto/...).',
        };
      }
      return { valid: true, normalizedUrl: parsed.toString() };
    }
    case 'colab_or_notebook': {
      const okHosts =
        host === 'colab.research.google.com' ||
        host === 'nbviewer.org' ||
        host === 'www.kaggle.com' ||
        host === 'kaggle.com' ||
        host === 'github.com' ||
        host === 'www.github.com' ||
        host === 'deepnote.com' ||
        host === 'drive.google.com';
      if (!okHosts) {
        return {
          valid: false,
          error:
            'Accepted notebook hosts: Google Colab, Kaggle, nbviewer, GitHub (.ipynb), Deepnote, or Google Drive.',
        };
      }
      if (!pathname || pathname === '/') {
        return {
          valid: false,
          error: 'Please paste the direct link to your notebook file, not the homepage.',
        };
      }
      return { valid: true, normalizedUrl: parsed.toString() };
    }
    case 'live_url': {
      if (host === 'example.com' || host === 'www.example.com') {
        return { valid: false, error: 'Please replace placeholder URLs with your real live deployment link.' };
      }
      return { valid: true, normalizedUrl: parsed.toString() };
    }
    default:
      return { valid: true, normalizedUrl: parsed.toString() };
  }
}

export function validateSubmissionFileClientOrServer(params: {
  fileName: string;
  sizeBytes: number;
  acceptedFormats?: string[];
  maxFileSizeMb?: number;
}): { valid: boolean; error?: string; extension?: string } {
  const cleanName = String(params.fileName || '').trim();
  if (!cleanName) return { valid: false, error: 'File name is missing.' };
  const dotIdx = cleanName.lastIndexOf('.');
  const ext = dotIdx > 0 ? cleanName.slice(dotIdx).toLowerCase() : '';
  if (!ext || BLOCKED_UPLOAD_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      error: `File type "${ext || 'unknown'}" is blocked for security reasons.`,
    };
  }
  const allowed = (params.acceptedFormats && params.acceptedFormats.length > 0
    ? params.acceptedFormats
    : DEFAULT_ACCEPTED_FILE_FORMATS
  ).map((e) => e.toLowerCase());
  if (!allowed.includes(ext)) {
    return {
      valid: false,
      error: `File format "${ext}" is not accepted for this assignment. Accepted: ${allowed.join(', ')}`,
    };
  }
  const maxBytes = Math.min(10, Math.max(1, Number(params.maxFileSizeMb || 5))) * 1024 * 1024;
  if (!Number.isFinite(params.sizeBytes) || params.sizeBytes <= 0) {
    return { valid: false, error: 'File appears to be empty.' };
  }
  if (params.sizeBytes > maxBytes) {
    return {
      valid: false,
      error: `File size exceeds the maximum allowed limit of ${Math.round(maxBytes / (1024 * 1024))} MB.`,
    };
  }
  return { valid: true, extension: ext };
}

export interface DomainSubmissionValidationResult {
  valid: boolean;
  errors: Record<string, string>;
  summaryError?: string;
  cleanedLinks: Record<string, string>;
  satisfiedMandatoryCount: number;
  totalMandatoryCount: number;
}

/**
 * Validates a student submission strictly against the resolved domain/assignment config.
 * - Mandatory standalone fields cannot be skipped (URL or uploaded file satisfies url_or_file fields).
 * - Mandatory OR groups require at least ONE field in the group.
 * - Optional fields may stay completely empty.
 * - Any provided URL must pass its domain-specific validator.
 */
export function validateDomainSubmission(params: {
  config: AssignmentSubmissionConfig;
  submittedLinks: Record<string, string>;
  uploadedFiles: UploadedSubmissionFileMeta[];
  notes?: string;
}): DomainSubmissionValidationResult {
  const { config, submittedLinks, uploadedFiles, notes } = params;
  const errors: Record<string, string> = {};
  const cleanedLinks: Record<string, string> = {};

  const allAllowedFields = new Set<SubmissionFieldKey>([
    ...config.mandatoryFields,
    ...(config.mandatoryOneOfGroups || []).flatMap((g) => g.fields),
    ...config.optionalFields,
  ]);

  const hasFileForField = (fieldKey: string) =>
    Array.isArray(uploadedFiles) && uploadedFiles.some((f) => f.fieldKey === fieldKey);

  // Validate all non-empty submitted URLs
  for (const [key, raw] of Object.entries(submittedLinks || {})) {
    const val = String(raw || '').trim();
    if (!val) continue;
    if (!allAllowedFields.has(key as SubmissionFieldKey)) continue;
    const check = validateSubmissionFieldUrl(key as SubmissionFieldKey, val);
    if (!check.valid) {
      errors[key] = check.error || 'Invalid URL.';
    } else if (check.normalizedUrl) {
      cleanedLinks[key] = check.normalizedUrl;
    }
  }

  let satisfiedMandatoryCount = 0;
  const totalMandatoryCount =
    config.mandatoryFields.length + (config.mandatoryOneOfGroups?.length || 0);

  // Standalone mandatory fields
  for (const fieldKey of config.mandatoryFields) {
    const meta = SUBMISSION_FIELD_CATALOG[fieldKey];
    const hasLink = Boolean(cleanedLinks[fieldKey]);
    const hasFile = hasFileForField(fieldKey);
    const hasRawInvalid = Boolean(errors[fieldKey]);
    if (hasLink || hasFile) {
      satisfiedMandatoryCount += 1;
    } else if (!hasRawInvalid) {
      errors[fieldKey] = `${meta?.label || fieldKey} is required.`;
    }
  }

  // OR mandatory groups
  for (const group of config.mandatoryOneOfGroups || []) {
    const satisfied = group.fields.some(
      (fieldKey) => Boolean(cleanedLinks[fieldKey]) || hasFileForField(fieldKey)
    );
    if (satisfied) {
      satisfiedMandatoryCount += 1;
    } else {
      const anyInvalid = group.fields.some((fk) => Boolean(errors[fk]));
      if (!anyInvalid) {
        errors[group.id] = `Please provide at least one: ${group.label}.`;
      }
    }
  }

  if (notes && notes.length > 50000) {
    errors.notes = 'Implementation notes must be 50,000 characters or fewer.';
  }

  const errorKeys = Object.keys(errors);
  return {
    valid: errorKeys.length === 0,
    errors,
    summaryError: errorKeys.length > 0 ? errors[errorKeys[0]] : undefined,
    cleanedLinks,
    satisfiedMandatoryCount,
    totalMandatoryCount,
  };
}

/** Projects domain-specific submitted links into existing legacy Submission URL fields for full compatibility. */
export function extractLegacyUrlFields(submittedLinks: Record<string, string>): {
  githubUrl?: string;
  projectUrl?: string;
  driveURL?: string;
  pdfUrl?: string;
  imageUrl?: string;
} {
  const out: {
    githubUrl?: string;
    projectUrl?: string;
    driveURL?: string;
    pdfUrl?: string;
    imageUrl?: string;
  } = {};

  for (const [key, url] of Object.entries(submittedLinks || {})) {
    if (!url) continue;
    const meta = SUBMISSION_FIELD_CATALOG[key as SubmissionFieldKey];
    if (!meta?.legacyField) continue;
    if (!out[meta.legacyField]) {
      out[meta.legacyField] = url;
    }
  }
  return out;
}

/** Maps all link keys into clean human-readable labels for the Admin review panel. */
export function formatSubmittedLinksForDisplay(
  submittedLinks?: Record<string, string>
): Array<{ fieldKey: string; label: string; url: string }> {
  if (!submittedLinks || typeof submittedLinks !== 'object') return [];
  return Object.entries(submittedLinks)
    .filter(([, url]) => typeof url === 'string' && /^https?:\/\//i.test(url.trim()))
    .map(([key, url]) => ({
      fieldKey: key,
      label: SUBMISSION_FIELD_CATALOG[key as SubmissionFieldKey]?.label || key.replace(/_/g, ' '),
      url: url.trim(),
    }));
}
