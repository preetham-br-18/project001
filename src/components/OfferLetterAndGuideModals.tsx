import React from 'react';
import { motion } from 'framer-motion';
import { X, Printer, Award, CheckCircle2, FileText, ShieldCheck } from 'lucide-react';
import { CertificateRecord, InternshipRecord, ProjectTask, UserProfile } from '../types';

export const OfferLetterModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  user: UserProfile;
  internship: InternshipRecord;
}> = ({ isOpen, onClose, user, internship }) => {
  if (!isOpen) return null;

  const refId = `VI-OFFER-${new Date().getFullYear()}-${user.uid.slice(0, 6).toUpperCase()}`;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl overflow-hidden my-8"
      >
        <div className="px-6 py-4 border-b border-[#E0DFDC] flex items-center justify-between bg-slate-50 no-print">
          <div className="flex items-center gap-2 font-bold text-[#191919]">
            <FileText className="w-5 h-5 text-[#0A66C2]" />
            Official Internship Offer Letter
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div id="printable-offer" className="p-8 sm:p-12 space-y-6 text-slate-800 bg-white">
          <div className="flex items-start justify-between border-b-2 border-[#0A66C2] pb-6">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-[#0A66C2] text-white font-extrabold text-lg flex items-center justify-center">
                VI
              </div>
              <div>
                <h1 className="text-2xl font-extrabold text-[#191919]">VirIntern</h1>
                <p className="text-xs text-[#666666] uppercase tracking-widest font-semibold">
                  Virtual Internship & Credentialing Platform
                </p>
              </div>
            </div>
            <div className="text-right text-xs text-slate-600">
              <p className="font-semibold text-[#191919]">Ref: {refId}</p>
              <p>Date: {new Date(internship.startDate).toLocaleDateString()}</p>
            </div>
          </div>

          <div className="text-center py-2">
            <h2 className="text-xl font-bold uppercase tracking-wider text-[#0A66C2]">
              Official Letter of Internship Appointment
            </h2>
          </div>

          <div className="space-y-4 text-sm leading-relaxed">
            <p>
              Dear <span className="font-bold text-[#191919]">{user.name}</span>,
            </p>
            <p>
              We are pleased to offer you an official{' '}
              <span className="font-semibold">1-Month Virtual Internship</span> position with{' '}
              <span className="font-semibold">VirIntern</span> in the{' '}
              <span className="font-bold text-[#0A66C2]">{internship.domainName}</span> track.
            </p>
            <div className="bg-slate-50 border border-[#E0DFDC] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-slate-500">Intern Name:</span>
                <p className="font-bold text-[#191919]">{user.name}</p>
              </div>
              <div>
                <span className="text-slate-500">Track / Domain:</span>
                <p className="font-bold text-[#191919]">{internship.domainName}</p>
              </div>
              <div>
                <span className="text-slate-500">Program Duration:</span>
                <p className="font-bold text-[#191919]">
                  {new Date(internship.startDate).toLocaleDateString()} –{' '}
                  {new Date(internship.endDate).toLocaleDateString()} (30 Days)
                </p>
              </div>
              <div>
                <span className="text-slate-500">Mode & Structure:</span>
                <p className="font-bold text-[#191919]">Virtual / 5 Sequential Milestones</p>
              </div>
            </div>
            <p>
              During this structured virtual program, you will complete five industry-aligned
              project milestones evaluated by VirIntern mentors and automated rubric systems. Upon
              achieving 100% completion across all milestones, you will be eligible for a
              verifiable VirIntern Completion Certificate and Appreciation Letter.
            </p>
          </div>

          <div className="pt-8 border-t border-[#E0DFDC] flex items-end justify-between">
            <div>
              <p className="font-serif italic text-lg text-[#0A66C2]">VirIntern Mentorship Board</p>
              <p className="text-xs font-semibold text-slate-600 mt-1">
                Authorized Signatory • VirIntern Program Office
              </p>
            </div>
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold">
              <ShieldCheck className="w-4 h-4" />
              Verified Offer
            </div>
          </div>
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
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl overflow-hidden my-8"
      >
        <div className="px-6 py-4 border-b border-[#E0DFDC] flex items-center justify-between bg-slate-50 no-print">
          <div className="font-bold text-[#191919]">
            {domainName} — Complete Tasks Guide
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div id="printable-guide" className="p-6 sm:p-10 space-y-6 max-h-[80vh] overflow-y-auto">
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
  onClose: () => void;
}> = ({ certificate, onClose }) => {
  if (!certificate) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl overflow-hidden my-8"
      >
        <div className="px-6 py-4 border-b border-[#E0DFDC] flex items-center justify-between bg-slate-50 no-print">
          <div className="flex items-center gap-2 font-bold text-[#191919]">
            <Award className="w-5 h-5 text-[#0A66C2]" />
            Verified Certificate of {certificate.type}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0A66C2] hover:bg-[#004182] text-white text-xs font-semibold cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Download PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-6 sm:p-10 bg-slate-100">
          <div
            id="printable-certificate"
            className="bg-white border-8 border-indigo-950 rounded-xl p-8 sm:p-12 text-center space-y-6 shadow-lg"
          >
            <div className="flex items-center justify-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-[#0A66C2] text-white font-extrabold flex items-center justify-center">
                VI
              </div>
              <span className="text-2xl font-extrabold text-[#191919]">VirIntern</span>
            </div>

            <div className="space-y-1">
              <p className="text-xs font-bold tracking-[0.25em] uppercase text-[#0A66C2]">
                Certificate of {certificate.type}
              </p>
              <h2 className="text-3xl sm:text-4xl font-serif font-bold text-indigo-950">
                {certificate.studentName}
              </h2>
            </div>

            <p className="max-w-xl mx-auto text-sm sm:text-base text-slate-600 leading-relaxed">
              has successfully completed all five verified project milestones in the{' '}
              <span className="font-bold text-[#191919]">{certificate.internshipTitle}</span>{' '}
              ({certificate.internshipDomain}) virtual internship program from{' '}
              <span className="font-semibold">
                {new Date(certificate.startDate).toLocaleDateString()}
              </span>{' '}
              to{' '}
              <span className="font-semibold">
                {new Date(certificate.completionDate).toLocaleDateString()}
              </span>
              .
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-6 border-t border-slate-200 text-xs">
              <div>
                <p className="text-slate-400 uppercase font-semibold">Credential ID</p>
                <p className="font-mono font-bold text-[#191919] mt-0.5">
                  {certificate.certificateId}
                </p>
              </div>
              <div>
                <p className="text-slate-400 uppercase font-semibold">Issue Date</p>
                <p className="font-bold text-[#191919] mt-0.5">
                  {new Date(certificate.issueDate).toLocaleDateString()}
                </p>
              </div>
              <div>
                <p className="text-slate-400 uppercase font-semibold">Status & Grade</p>
                <p className="font-bold text-[#057642] mt-0.5">
                  {certificate.status.toUpperCase()} • {certificate.grade || 'A+ Distinction'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
