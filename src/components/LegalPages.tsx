import React from 'react';
import { ArrowLeft, Mail, AlertCircle } from 'lucide-react';
import type { ActiveTab } from './Navbar';
import { VIRINTERN_SUPPORT_EMAIL, VIRINTERN_WEBSITE_URL } from './Footer';

type LegalRouteTab = 'privacy-policy' | 'terms-and-conditions' | 'refund-policy';

interface LegalSection {
  id: string;
  heading: string;
  content: React.ReactNode;
}

interface LegalPageProps {
  onBack: () => void;
  onSelectTab: (tab: ActiveTab) => void;
}

const LEGAL_NAV_ITEMS: { id: LegalRouteTab; label: string; href: string }[] = [
  { id: 'privacy-policy', label: 'Privacy Policy', href: '/privacy-policy' },
  { id: 'terms-and-conditions', label: 'Terms & Conditions', href: '/terms-and-conditions' },
  { id: 'refund-policy', label: 'Refund & Cancellation Policy', href: '/refund-policy' },
];

const OwnerPlaceholder: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="rounded-xl bg-amber-50/75 border border-amber-200/80 px-4 py-3 text-sm text-amber-950 leading-relaxed flex items-start gap-2.5">
    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
    <div>
      <span className="font-semibold text-amber-900">Owner approval required: </span>
      <span>{children}</span>
    </div>
  </div>
);

const EmailLink: React.FC = () => (
  <a
    href={`mailto:${VIRINTERN_SUPPORT_EMAIL}`}
    className="font-semibold text-[#0A66C2] hover:underline break-all"
  >
    {VIRINTERN_SUPPORT_EMAIL}
  </a>
);

const LegalPageLayout: React.FC<{
  activePolicy: LegalRouteTab;
  title: string;
  subtitle: string;
  lastUpdated: string;
  statusNote: string;
  sections: LegalSection[];
  onBack: () => void;
  onSelectTab: (tab: ActiveTab) => void;
}> = ({
  activePolicy,
  title,
  subtitle,
  lastUpdated,
  statusNote,
  sections,
  onBack,
  onSelectTab,
}) => {
  const handlePolicySwitch = (
    event: React.MouseEvent<HTMLAnchorElement>,
    tab: LegalRouteTab
  ) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    onSelectTab(tab);
  };

  return (
    <div className="bg-gradient-to-b from-sky-50/80 via-white to-[#F8FAFC] min-h-[70vh]">
      {/* Header Band */}
      <div className="border-b border-sky-200/70 bg-gradient-to-b from-sky-50/90 to-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-8 pb-6 sm:pt-10 sm:pb-8 space-y-5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0A66C2] hover:text-blue-800 transition-colors cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0A66C2]/40"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to VirIntern</span>
          </button>

          <div className="max-w-3xl space-y-2.5">
            <p className="text-xs font-bold uppercase tracking-wider text-[#0A66C2]">
              VirIntern Legal
            </p>
            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-slate-900">
              {title}
            </h1>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed">{subtitle}</p>
            <p className="text-xs text-slate-500 pt-1">
              Last updated: {lastUpdated} <span aria-hidden="true">·</span> {statusNote}
            </p>
          </div>

          {/* Switcher between the 3 legal policies */}
          <nav
            aria-label="Legal documents"
            className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-2 border-t border-sky-100"
          >
            {LEGAL_NAV_ITEMS.map((item) => {
              const isActive = item.id === activePolicy;
              return (
                <a
                  key={item.id}
                  href={item.href}
                  onClick={(e) => handlePolicySwitch(e, item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`py-2 text-sm font-semibold transition-colors border-b-2 ${
                    isActive
                      ? 'text-[#0A66C2] border-[#0A66C2]'
                      : 'text-slate-600 border-transparent hover:text-[#0A66C2]'
                  }`}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>
        </div>
      </div>

      {/* Main Content + Desktop Contents */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 sm:py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
          {/* Desktop Table of Contents */}
          <aside className="hidden lg:block lg:col-span-3 sticky top-24">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
              On this page
            </p>
            <nav aria-label="Page sections" className="space-y-1">
              {sections.map((section, index) => (
                <a
                  key={section.id}
                  href={`#${section.id}`}
                  className="block py-1.5 text-xs font-medium text-slate-600 hover:text-[#0A66C2] transition-colors leading-snug"
                >
                  {index + 1}. {section.heading}
                </a>
              ))}
            </nav>
          </aside>

          {/* Readable Policy Article */}
          <article className="lg:col-span-9 max-w-3xl space-y-8">
            {sections.map((section, index) => (
              <section
                key={section.id}
                id={section.id}
                className={`scroll-mt-24 space-y-3 ${
                  index > 0 ? 'pt-8 border-t border-slate-200/80' : ''
                }`}
              >
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                  {index + 1}. {section.heading}
                </h2>
                <div className="space-y-3 text-sm sm:text-[15px] text-slate-700 leading-relaxed">
                  {section.content}
                </div>
              </section>
            ))}

            {/* Bottom Support Box */}
            <div className="pt-8 border-t border-slate-200/80">
              <div className="rounded-2xl bg-sky-50/75 border border-sky-200/80 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h3 className="text-base font-bold text-slate-900">
                    Questions about this policy?
                  </h3>
                  <p className="text-sm text-slate-600">
                    Contact VirIntern support at <EmailLink /> for clarification or assistance.
                  </p>
                </div>
                <a
                  href={`mailto:${VIRINTERN_SUPPORT_EMAIL}`}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#0A66C2] hover:bg-blue-700 text-white text-sm font-semibold transition-colors shrink-0"
                >
                  <Mail className="w-4 h-4" />
                  <span>Email Support</span>
                </a>
              </div>
            </div>
          </article>
        </div>
      </div>
    </div>
  );
};

export const PrivacyPolicyPage: React.FC<LegalPageProps> = ({ onBack, onSelectTab }) => {
  const sections: LegalSection[] = [
    {
      id: 'information-we-collect',
      heading: 'Information We Collect',
      content: (
        <>
          <p>
            VirIntern (<a href={VIRINTERN_WEBSITE_URL} className="text-[#0A66C2] hover:underline">virintern.vercel.app</a>)
            collects information necessary to operate virtual internship tracks, talent discovery,
            certificate verification, and digital resource purchases. Depending on how you use the
            platform, we may collect:
          </p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>
              <strong>Student information:</strong> Name, email address, profile photo, college or
              academic background, selected domain tracks, skills, bio, GitHub/LinkedIn/portfolio
              links, leaderboard visibility preferences, milestone submissions, scores, and
              internship applications.
            </li>
            <li>
              <strong>Recruiter and company information:</strong> Representative name, work email
              address, company name, website, verification details, job or internship listings, and
              candidate shortlisting or interview status updates.
            </li>
            <li>
              <strong>Transaction and order metadata:</strong> Product ID, order ID, purchase
              status, Razorpay order/payment references, amount paid, currency, and delivery access
              status for VirIntern Store purchases or paid career kits.
            </li>
            <li>
              <strong>Support communications:</strong> Messages, attachments, or inquiry details
              sent to <EmailLink />.
            </li>
          </ul>
        </>
      ),
    },
    {
      id: 'firebase-auth-and-firestore',
      heading: 'Firebase Authentication and Data Storage',
      content: (
        <>
          <p>
            VirIntern uses <strong>Firebase Authentication</strong> to manage user accounts and{' '}
            <strong>Cloud Firestore</strong> (hosted on Google Cloud infrastructure) to store
            application data such as user profiles, internship enrollments, submissions,
            opportunities, notifications, credentials, store products, and purchase records.
          </p>
          <p>
            Access to Firestore records is enforced through role-based security rules and
            server-side Firebase ID token verification so that students, recruiters, and
            administrators can only access the information permitted for their role.
          </p>
        </>
      ),
    },
    {
      id: 'sign-in-methods',
      heading: 'Google Sign-In and Email Authentication',
      content: (
        <>
          <p>Users may authenticate with VirIntern using supported Firebase methods:</p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>
              <strong>Email and password authentication:</strong> When registering with an email
              address and password, VirIntern sends a verification link via Firebase
              Authentication. Access to protected dashboards requires a verified email address.
              VirIntern does not store plaintext passwords in application records.
            </li>
            <li>
              <strong>Google Sign-In:</strong> When choosing Google Sign-In, Google shares basic
              identity attributes (such as your name, email address, and profile image URL) with
              Firebase Authentication to create or sign into your VirIntern account.
            </li>
          </ul>
        </>
      ),
    },
    {
      id: 'profile-and-application-data',
      heading: 'Profile, Submission, and Application Information',
      content: (
        <>
          <p>
            Students can submit internship tasks, project links, and opportunity applications
            through the platform. Where you opt in to talent discovery or apply to a company
            opportunity, approved corporate partners and recruiters may view relevant profile
            details, portfolio links, verified scores, and application status to evaluate your
            candidacy and update your shortlist or interview status.
          </p>
          <p>
            Issued certificates, offer letters, and appreciation letters can be checked on the
            public verification page using their official credential ID so employers and
            institutions can confirm authenticity.
          </p>
        </>
      ),
    },
    {
      id: 'how-we-use-and-protect',
      heading: 'How Information Is Used and Protected',
      content: (
        <>
          <p>We use collected information to:</p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>Create, verify, and secure student, recruiter, and administrator accounts.</li>
            <li>Deliver virtual internship tracks, track milestones, and evaluate submissions.</li>
            <li>Generate and verify official VirIntern credentials and notifications.</li>
            <li>Operate the talent leaderboard and synchronize opportunity shortlist statuses.</li>
            <li>Process store orders, verify payments, and grant access to purchased resources.</li>
            <li>Respond to support inquiries, prevent abuse, and maintain platform reliability.</li>
          </ul>
          <p>
            We protect data using encrypted HTTPS connections, Firebase security rules,
            authenticated server routes, HMAC-SHA256 payment signature verification, and strict
            separation of private server credentials from browser code.
          </p>
        </>
      ),
    },
    {
      id: 'razorpay-payments',
      heading: 'Payment Processing Through Razorpay',
      content: (
        <>
          <p>
            Payments for VirIntern Store products and eligible paid services are processed through{' '}
            <strong>Razorpay</strong>. When you initiate checkout, our backend creates a Razorpay
            order and verifies the returned payment signature server-side before unlocking access.
          </p>
          <p>
            Sensitive financial details such as full card numbers, CVV codes, bank account
            credentials, or UPI PINs are handled directly by Razorpay in accordance with its own
            privacy and security policies. VirIntern does not store those payment secrets on its
            servers.
          </p>
        </>
      ),
    },
    {
      id: 'third-party-services',
      heading: 'Third-Party Services and Data Sharing',
      content: (
        <>
          <p>
            VirIntern does not sell personal information. We share data only with service providers
            and authorized parties required to run the platform:
          </p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>
              <strong>Google Firebase / Google Cloud:</strong> Authentication and Cloud Firestore
              storage.
            </li>
            <li>
              <strong>Razorpay:</strong> Payment checkout, order creation, and transaction
              verification.
            </li>
            <li>
              <strong>Vercel:</strong> Web application and API hosting infrastructure.
            </li>
            <li>
              <strong>Google Drive:</strong> External delivery of purchased digital files when
              provided for specific store products.
            </li>
            <li>
              <strong>Approved Partner Companies &amp; Recruiters:</strong> Only when you apply to
              an opportunity or enable profile visibility for talent discovery.
            </li>
          </ul>
        </>
      ),
    },
    {
      id: 'data-retention-and-deletion',
      heading: 'Data Retention and Deletion Requests',
      content: (
        <>
          <p>
            We retain account, submission, credential, and transaction records only for as long as
            needed to deliver VirIntern services, enable certificate verification, resolve
            disputes, and meet applicable legal or accounting obligations.
          </p>
          <OwnerPlaceholder>
            Specify VirIntern&apos;s exact retention schedule for inactive accounts, revoked
            credentials, and archived application or payment records.
          </OwnerPlaceholder>
          <p>
            To request deletion of your account or personal data, email <EmailLink /> from your
            registered email address. Certain records (such as verified payment logs required for
            accounting or anti-fraud integrity) may need to be retained where required by law.
          </p>
        </>
      ),
    },
    {
      id: 'your-rights-and-contact',
      heading: 'Your Privacy Rights and Contact Details',
      content: (
        <>
          <p>
            Depending on applicable laws, you may request access to, correction of, or deletion of
            your personal information, withdraw optional talent discovery visibility in your profile
            settings, or ask questions about how your data is handled by contacting <EmailLink />.
          </p>
          <OwnerPlaceholder>
            Confirm VirIntern&apos;s registered legal entity name, physical business address, and
            designated privacy/grievance contact details (if required by applicable law).
          </OwnerPlaceholder>
        </>
      ),
    },
  ];

  return (
    <LegalPageLayout
      activePolicy="privacy-policy"
      title="Privacy Policy"
      subtitle="How VirIntern collects, uses, stores, and protects information for students, recruiters, and companies."
      lastUpdated="December 22, 2026"
      statusNote="Includes owner-review placeholders"
      sections={sections}
      onBack={onBack}
      onSelectTab={onSelectTab}
    />
  );
};

export const TermsConditionsPage: React.FC<LegalPageProps> = ({ onBack, onSelectTab }) => {
  const sections: LegalSection[] = [
    {
      id: 'student-responsibilities',
      heading: 'Student Account Responsibilities',
      content: (
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            Provide accurate, complete registration and profile information, and verify your email
            address before accessing student dashboards.
          </li>
          <li>
            Keep your login credentials confidential and notify <EmailLink /> if you suspect
            unauthorized account access.
          </li>
          <li>
            Do not create duplicate accounts to manipulate rankings, assessments, offers, or
            credential records.
          </li>
        </ul>
      ),
    },
    {
      id: 'recruiter-responsibilities',
      heading: 'Recruiter and Company Responsibilities',
      content: (
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            Provide truthful company identity and verification details when registering a recruiter
            or corporate partner account.
          </li>
          <li>
            Publish only legitimate, accurate, and lawful internship or job opportunities subject
            to platform moderation.
          </li>
          <li>
            Use student profiles, contact links, and application materials strictly for genuine
            recruitment and evaluation purposes, without scraping, reselling, or spamming
            candidates.
          </li>
        </ul>
      ),
    },
    {
      id: 'application-and-selection',
      heading: 'Internship Application and Selection Process',
      content: (
        <p>
          Virtual internship tracks, partner opportunity listings, and recruiter shortlisting
          workflows are managed through VirIntern portals. Submitting an application, enrolling in
          a track, or appearing on a shortlist indicates participation in an evaluation workflow
          only and does not guarantee final selection, an interview, or an offer from any company.
        </p>
      ),
    },
    {
      id: 'assessments-and-leaderboard',
      heading: 'Skill Assessments and Leaderboard Rules',
      content: (
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            All submitted projects, links, repositories, and assessments must be your own original
            work unless team collaboration is explicitly permitted.
          </li>
          <li>
            Plagiarism, falsified outputs, automated manipulation, or misleading evidence may
            result in rejected submissions, score adjustments, or leaderboard removal.
          </li>
          <li>
            VirIntern may review and update scoring or ranking criteria to preserve fairness and
            evaluation quality across domains.
          </li>
        </ul>
      ),
    },
    {
      id: 'certificates-and-completion',
      heading: 'Certificates and Completion Requirements',
      content: (
        <p>
          Offer letters, completion certificates, and appreciation letters are issued only after
          required program milestones and administrator verification checks are satisfied. Each
          issued document carries a unique credential ID that can be checked on the VirIntern
          verification page. VirIntern reserves the right to revoke any credential obtained through
          fraud, misrepresentation, plagiarism, or violation of these terms.
        </p>
      ),
    },
    {
      id: 'no-job-guarantee',
      heading: 'No Guarantee of Employment or Placement',
      content: (
        <div className="rounded-xl bg-sky-50/80 border border-sky-200/80 p-4 text-slate-800">
          VirIntern provides educational virtual internships, project workflows, verifiable
          credentials, and optional career resources. Participation in VirIntern, completion of
          any track, leaderboard ranking, or purchase of digital resources{' '}
          <strong>does not guarantee a job, paid internship, interview, or placement</strong> with
          VirIntern or any partner company.
        </div>
      ),
    },
    {
      id: 'paid-products-and-services',
      heading: 'Paid Products and Services',
      content: (
        <>
          <p>
            VirIntern may offer optional digital publications, interview playbooks, resume kits, or
            other paid products through the VirIntern Store. Prices, descriptions, and delivery
            details are displayed prior to checkout. Payments are processed via Razorpay and
            verified before digital access is granted.
          </p>
          <p>
            Refunds, cancellations, duplicate charges, and failed transactions are governed by our{' '}
            <a
              href="/refund-policy"
              onClick={(e) => {
                e.preventDefault();
                onSelectTab('refund-policy');
              }}
              className="font-semibold text-[#0A66C2] hover:underline"
            >
              Refund &amp; Cancellation Policy
            </a>
            .
          </p>
        </>
      ),
    },
    {
      id: 'ip-and-platform-misuse',
      heading: 'Intellectual Property and Platform Misuse',
      content: (
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            VirIntern branding, logos, interface design, certificate templates, playbooks, and
            purchased digital guides remain the intellectual property of VirIntern or its
            licensors. Purchased digital resources are for personal, non-commercial use and may not
            be redistributed or resold.
          </li>
          <li>
            Students retain ownership of their own original code and projects, while granting
            VirIntern permission to review, display, and verify submissions as required to operate
            the platform.
          </li>
          <li>
            You must not attempt to bypass authentication, probe vulnerabilities, interfere with
            payment verification, upload malware, or misuse platform APIs.
          </li>
        </ul>
      ),
    },
    {
      id: 'suspension-and-termination',
      heading: 'Account Suspension and Termination',
      content: (
        <p>
          VirIntern may suspend or terminate accounts that violate these terms, submit fraudulent
          information or credentials, abuse other users, misuse paid content, or create security
          risks. Users may also request account closure by contacting <EmailLink />.
        </p>
      ),
    },
    {
      id: 'changes-and-contact',
      heading: 'Changes to Terms and Contact Information',
      content: (
        <>
          <p>
            VirIntern may update these Terms &amp; Conditions from time to time as platform
            features, policies, or legal requirements evolve. Updated terms will be posted on this
            page with a revised date.
          </p>
          <OwnerPlaceholder>
            Confirm the governing law, jurisdiction, legal entity name, and any dispute-resolution
            clause applicable to VirIntern before finalizing these terms.
          </OwnerPlaceholder>
          <p>
            Questions regarding these terms can be sent to <EmailLink />.
          </p>
        </>
      ),
    },
  ];

  return (
    <LegalPageLayout
      activePolicy="terms-and-conditions"
      title="Terms & Conditions"
      subtitle="The rules and responsibilities governing accounts, virtual internships, assessments, credentials, and paid resources on VirIntern."
      lastUpdated="December 22, 2026"
      statusNote="Includes owner-review placeholders"
      sections={sections}
      onBack={onBack}
      onSelectTab={onSelectTab}
    />
  );
};

export const RefundPolicyPage: React.FC<LegalPageProps> = ({ onBack, onSelectTab }) => {
  const sections: LegalSection[] = [
    {
      id: 'refund-eligibility',
      heading: 'Refund Eligibility',
      content: (
        <>
          <p>
            VirIntern reviews refund requests fairly based on transaction verification, delivery
            status, and the final policy approved by the platform owner.
          </p>
          <OwnerPlaceholder>
            Insert the exact refund eligibility rules approved by VirIntern (for example, which
            paid products or services qualify for a refund, whether a refund window applies, and
            conditions under which refunds are declined).
          </OwnerPlaceholder>
        </>
      ),
    },
    {
      id: 'cancellation-requests',
      heading: 'Cancellation Requests',
      content: (
        <>
          <p>
            Users wishing to request cancellation of an order or eligible service should email{' '}
            <EmailLink /> as soon as possible with their registered email address and Order ID.
          </p>
          <OwnerPlaceholder>
            Confirm whether cancellations are permitted after checkout, any cancellation cutoff
            period, and whether any administrative or gateway fees apply.
          </OwnerPlaceholder>
        </>
      ),
    },
    {
      id: 'duplicate-payments',
      heading: 'Duplicate Payments',
      content: (
        <>
          <p>
            If you believe you were accidentally charged more than once for the same VirIntern
            order, please contact <EmailLink /> with your registered email address, Order ID, and
            each Razorpay Payment ID so our team can verify the transactions against Razorpay
            records.
          </p>
          <OwnerPlaceholder>
            Confirm the review and refund approval procedure and timeline for verified duplicate
            charges.
          </OwnerPlaceholder>
        </>
      ),
    },
    {
      id: 'failed-transactions',
      heading: 'Failed Transactions',
      content: (
        <>
          <p>
            Sometimes a payment attempt fails or times out even though an amount appears debited
            from your bank or UPI app. Before placing a repeat order, please check your order
            status in the VirIntern Store (under My Purchases or Retrieve Order) and verify your
            bank statement.
          </p>
          <p>
            Unconfirmed or failed Razorpay transactions are generally reconciled or reversed by
            the payment gateway or issuing bank according to their settlement procedures. If your
            amount remains deducted without order access, email <EmailLink /> with your payment
            reference details.
          </p>
          <OwnerPlaceholder>
            Confirm VirIntern&apos;s internal escalation step and expected follow-up timeframe for
            unresolved failed-but-debited transactions.
          </OwnerPlaceholder>
        </>
      ),
    },
    {
      id: 'processing-timelines',
      heading: 'Refund Processing Timelines',
      content: (
        <>
          <p>
            Any approved refunds are initiated back to the original payment method through Razorpay
            subject to bank and payment network settlement cycles.
          </p>
          <OwnerPlaceholder>
            Insert the exact refund initiation and estimated settlement timeline approved by the
            VirIntern owner (do not publish an unapproved number of business days).
          </OwnerPlaceholder>
        </>
      ),
    },
    {
      id: 'digital-products',
      heading: 'Digital Products and Downloadable Content',
      content: (
        <>
          <p>
            Many items in the VirIntern Store are digital publications, interview playbooks, resume
            kits, or downloadable guides delivered electronically (including via verified Google
            Drive links where applicable) after payment verification.
          </p>
          <OwnerPlaceholder>
            Specify whether digital products and downloadable content are non-refundable once
            accessed, downloaded, or delivered, and list any exceptions (such as inaccessible or
            defective files).
          </OwnerPlaceholder>
        </>
      ),
    },
    {
      id: 'contact-support',
      heading: 'How to Contact Support',
      content: (
        <>
          <p>
            To submit a refund, cancellation, duplicate-payment, or failed-transaction request,
            email <EmailLink /> and include the following details so we can investigate promptly:
          </p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>Full name and registered VirIntern email address.</li>
            <li>Order ID and product or service name.</li>
            <li>Razorpay Payment ID (or IDs, in case of a duplicate charge).</li>
            <li>Date of transaction and brief description of the issue.</li>
          </ul>
          <OwnerPlaceholder>
            Insert VirIntern&apos;s approved support response-time commitment if you wish to publish
            one here.
          </OwnerPlaceholder>
        </>
      ),
    },
  ];

  return (
    <LegalPageLayout
      activePolicy="refund-policy"
      title="Refund & Cancellation Policy"
      subtitle="Clear guidance on refund requests, cancellations, duplicate or failed payments, and digital products on VirIntern."
      lastUpdated="December 22, 2026"
      statusNote="Draft — owner approval required for marked placeholders"
      sections={sections}
      onBack={onBack}
      onSelectTab={onSelectTab}
    />
  );
};
