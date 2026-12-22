import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { X, Printer, Award, CheckCircle2, FileText, Loader2 } from 'lucide-react';
import {
  CertificateRecord,
  InternshipRecord,
  IssuedDocumentRecord,
  ProjectTask,
  UserProfile,
} from '../types';
import { dataService } from '../services/dataService';
import {
  buildPrivacySafeStudentIdentifier,
  getDocumentTypeLabel,
  resolveTemplateForDomain,
} from '../utils/documentSecurity';
import { OfficialDocumentPreview } from './OfficialDocumentPreview';

export const OfferLetterModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  user: UserProfile;
  internship: InternshipRecord;
  preloadedDocument?: IssuedDocumentRecord | null;
}> = ({ isOpen, onClose, user, internship, preloadedDocument }) => {
  const [issuedDoc, setIssuedDoc] = useState<IssuedDocumentRecord | null>(
    preloadedDocument || null
  );
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  useEffect(() => {
    if (!isOpen) return;
    if (preloadedDocument) {
      setIssuedDoc(preloadedDocument);
      setLoadError(null);
      return;
    }
    let active = true;
    setLoading(true);
    setLoadError(null);
    dataService
      .ensureOfferLetterForInternship(user, internship)
      .then((docRec) => {
        if (active) setIssuedDoc(docRec);
      })
      .catch((err: any) => {
        if (active) {
          setLoadError(err?.message || 'Unable to prepare offer letter right now.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, user.uid, internship.domainId, preloadedDocument, retryToken]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl overflow-hidden my-auto max-h-[90dvh] flex flex-col"
      >
        <div className="px-4 sm:px-6 py-3.5 border-b border-[#E0DFDC] flex items-center justify-between gap-2 bg-slate-50 no-print shrink-0">
          <div className="flex items-center gap-2 font-bold text-[#191919] text-sm sm:text-base min-w-0">
            <FileText className="w-5 h-5 text-[#0A66C2] shrink-0" />
            <span className="truncate">Official {internship.domainName} Offer Letter</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200 cursor-pointer shrink-0"
            aria-label="Close offer letter"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-8 bg-slate-100 overflow-y-auto">
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-600">
              <Loader2 className="w-6 h-6 animate-spin text-[#0A66C2]" />
              <span>Preparing domain-matched official offer letter...</span>
            </div>
          ) : loadError || !issuedDoc ? (
            <div className="py-12 px-4 flex flex-col items-center justify-center gap-3 text-center">
              <p className="text-sm font-semibold text-red-700">
                {loadError || 'Offer letter record could not be loaded.'}
              </p>
              <button
                type="button"
                onClick={() => setRetryToken((t) => t + 1)}
                className="px-4 py-2 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : (
            <OfficialDocumentPreview documentRecord={issuedDoc} />
          )}
        </div>
      </motion.div>
    </div>
  );
};

export const TasksGuideModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  domainName: string;
  tasks: ProjectTask[];
}> = ({ isOpen, onClose, domainName, tasks }) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl overflow-hidden my-auto max-h-[90dvh] flex flex-col"
      >
        <div className="px-4 sm:px-6 py-3.5 border-b border-[#E0DFDC] flex flex-wrap items-center justify-between gap-2 bg-slate-50 no-print shrink-0">
          <div className="font-bold text-[#191919] text-sm sm:text-base min-w-0 truncate">
            {domainName} — Complete Tasks Guide
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200 cursor-pointer"
              aria-label="Close tasks guide"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div id="printable-guide" className="p-5 sm:p-10 space-y-6 overflow-y-auto">
          <div className="border-b border-[#E0DFDC] pb-4">
            <h1 className="text-2xl font-extrabold text-[#191919]">
              VirIntern Tasks Guide: {domainName}
            </h1>
            <p className="text-sm text-[#666666] mt-1">
              5 Sequential Milestones • Minimum Passing Score: 70/100 per task
            </p>
          </div>

          <div className="space-y-5">
            {tasks.map((task) => (
              <div
                key={task.id}
                className="rounded-xl border border-[#E0DFDC] p-5 space-y-3 bg-slate-50/50"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-bold text-base text-[#191919]">{task.title}</h3>
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-[#0A66C2]">
                    {task.difficulty}
                  </span>
                </div>
                <p className="text-sm text-[#666666]">{task.objective}</p>
                <div>
                  <p className="text-xs font-bold uppercase text-slate-500 mb-1.5">
                    Deliverable Checklist
                  </p>
                  <ul className="space-y-1">
                    {task.instructions.map((inst, idx) => (
                      <li key={idx} className="text-xs text-slate-700 flex items-start gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#057642] shrink-0 mt-0.5" />
                        <span>{inst}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <p className="text-xs text-slate-600 pt-1">
                  <span className="font-semibold">Expected Output:</span> {task.expectedOutput}
                </p>
              </div>
            ))}
          </div>
        </div>
      </motion.div>
    </div>
  );
};

export const CertificateModal: React.FC<{
  certificate: CertificateRecord | null;
  issuedDocument?: IssuedDocumentRecord | null;
  onClose: () => void;
}> = ({ certificate, issuedDocument, onClose }) => {
  const [resolvedDoc, setResolvedDoc] = useState<IssuedDocumentRecord | null>(
    issuedDocument || null
  );

  useEffect(() => {
    if (issuedDocument) {
      setResolvedDoc(issuedDocument);
      return;
    }
    if (!certificate) {
      setResolvedDoc(null);
      return;
    }

    let active = true;
    const loadMatchedDoc = async () => {
      try {
        const userDocs = certificate.userId
          ? await dataService.getUserIssuedDocuments(certificate.userId)
          : [];
        const exact = userDocs.find(
          (d) => d.documentId === certificate.certificateId
        );
        if (exact && active) {
          setResolvedDoc(exact);
          return;
        }

        const templates = await dataService.getDocumentTemplates(true);
        const domId = certificate.domainId || 'web-dev';
        const tpl = resolveTemplateForDomain(
          templates,
          domId,
          certificate.internshipDomain,
          'certificate'
        );
        const docType =
          certificate.type === 'Appreciation'
            ? 'appreciation_certificate'
            : 'certificate';

        if (active) {
          setResolvedDoc({
            id: certificate.certificateId,
            documentId: certificate.certificateId,
            documentType: docType,
            userId: certificate.userId,
            studentName: certificate.studentName,
            studentIdentifier: buildPrivacySafeStudentIdentifier(
              certificate.userId || certificate.certificateId
            ),
            internshipId: `${certificate.userId}_${domId}`,
            domainId: tpl.domainId,
            domainName: certificate.internshipDomain || tpl.domainName,
            roleTitle: tpl.roleTitle,
            templateId: certificate.templateId || tpl.id,
            templateVersion: Number(certificate.templateVersion || tpl.version),
            templateSnapshot: {
              templateId: tpl.id,
              templateVersion: tpl.version,
              roleTitle: tpl.roleTitle,
              headline:
                docType === 'appreciation_certificate'
                  ? 'Certificate of Appreciation'
                  : tpl.headline,
              subheadline: tpl.subheadline,
              introText: tpl.introText,
              bodyText: tpl.bodyText,
              termsOrCitation:
                docType === 'appreciation_certificate'
                  ? 'Recognized for exemplary practical execution & milestone excellence'
                  : tpl.termsOrCitation,
              termsList: tpl.termsList,
              signatoryName: tpl.signatoryName,
              signatoryTitle: tpl.signatoryTitle,
              signatoryDepartment: tpl.signatoryDepartment,
              theme: tpl.theme,
            },
            issueDate: certificate.issueDate,
            startDate: certificate.startDate,
            endDate: certificate.completionDate,
            completionDate: certificate.completionDate,
            durationLabel: '30 Days (1 Month)',
            grade: certificate.grade || 'Distinction',
            status: certificate.status,
            verificationUrl: `/?verify=${encodeURIComponent(certificate.certificateId)}`,
            createdAt: '',
            updatedAt: '',
          });
        }
      } catch {
        // fallback ignored
      }
    };

    loadMatchedDoc();
    return () => {
      active = false;
    };
  }, [certificate, issuedDocument]);

  if (!certificate && !issuedDocument) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-5xl overflow-hidden my-auto max-h-[90dvh] flex flex-col"
      >
        <div className="px-4 sm:px-6 py-3.5 border-b border-[#E0DFDC] flex items-center justify-between gap-2 bg-slate-50 no-print shrink-0">
          <div className="flex items-center gap-2 font-bold text-[#191919] text-sm sm:text-base min-w-0">
            <Award className="w-5 h-5 text-[#0A66C2] shrink-0" />
            <span className="truncate">
              {resolvedDoc
                ? getDocumentTypeLabel(resolvedDoc.documentType)
                : `Verified Certificate of ${certificate?.type}`}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200 cursor-pointer shrink-0"
            aria-label="Close certificate preview"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-8 bg-slate-100 overflow-y-auto">
          {resolvedDoc ? (
            <OfficialDocumentPreview documentRecord={resolvedDoc} />
          ) : (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-600">
              <Loader2 className="w-6 h-6 animate-spin text-[#0A66C2]" />
              <span>Loading credential template...</span>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
};
