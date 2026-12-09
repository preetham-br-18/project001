import React, { useMemo, useRef } from 'react';
import { Award, Briefcase, Compass, Layers, ShieldCheck, TrendingUp } from 'lucide-react';
import { ThreeViewport } from './ThreeViewport';
import {
  buildCareerGrowthScene,
  buildCertificateShowcaseScene,
  buildCompanyEcosystemScene,
  buildInternshipWorkspaceScene,
  buildSkillAssessmentScene,
  buildTalentDiscoveryScene,
} from './scenesCore';

export type ShowcaseSceneKind =
  | 'internship'
  | 'skills'
  | 'talent'
  | 'career'
  | 'company'
  | 'certificate';

const FallbackPanel: React.FC<{ kind: ShowcaseSceneKind; label?: string }> = ({ kind, label }) => {
  const map = {
    internship: {
      icon: <Layers className="w-9 h-9 text-sky-400" />,
      title: 'Structured Internship Workspace',
      desc: 'Five sequential milestones with live repo & deployment verification.',
    },
    skills: {
      icon: <ShieldCheck className="w-9 h-9 text-sky-400" />,
      title: 'AI & Rubric Competency Engine',
      desc: 'Automated rubric pre-checks paired with mentor approval scoring.',
    },
    talent: {
      icon: <Compass className="w-9 h-9 text-sky-400" />,
      title: 'Verified Talent Discovery Mesh',
      desc: 'Companies shortlist high-performing verified graduates directly.',
    },
    career: {
      icon: <TrendingUp className="w-9 h-9 text-emerald-400" />,
      title: '5-Stage Career Ascension',
      desc: 'Level up from onboarding through capstone deployment mastery.',
    },
    company: {
      icon: <Briefcase className="w-9 h-9 text-sky-400" />,
      title: 'Partner Corporate Hiring Hub',
      desc: 'Verified employers publish roles and schedule cohort interviews.',
    },
    certificate: {
      icon: <Award className="w-9 h-9 text-sky-400" />,
      title: 'Publicly Verifiable Credentials',
      desc: 'Unique certificate IDs backed by completed milestone deliverables.',
    },
  }[kind];

  return (
    <div className="w-full h-full flex flex-col items-center justify-center text-center p-6 rounded-2xl vi-navy-glass border border-sky-400/20">
      <div className="w-16 h-16 rounded-2xl bg-sky-500/10 border border-sky-400/25 flex items-center justify-center mb-3">
        {map.icon}
      </div>
      <p className="text-sm font-bold text-white">{label || map.title}</p>
      <p className="text-xs text-slate-300 mt-1 max-w-xs">{map.desc}</p>
    </div>
  );
};

interface Section3DShowcaseProps {
  kind: ShowcaseSceneKind;
  ariaLabel: string;
  className?: string;
  focusTier?: number;
  certificateMeta?: {
    recipient?: string;
    domain?: string;
    certId?: string;
  };
}

export const Section3DShowcase: React.FC<Section3DShowcaseProps> = ({
  kind,
  ariaLabel,
  className = 'h-[300px] sm:h-[340px] lg:h-[380px]',
  focusTier = 0,
  certificateMeta,
}) => {
  const focusTierRef = useRef<number>(focusTier);
  focusTierRef.current = focusTier;

  const sceneBuilder = useMemo(() => {
    switch (kind) {
      case 'internship':
        return buildInternshipWorkspaceScene;
      case 'skills':
        return buildSkillAssessmentScene(focusTierRef);
      case 'talent':
        return buildTalentDiscoveryScene;
      case 'career':
        return buildCareerGrowthScene;
      case 'company':
        return buildCompanyEcosystemScene;
      case 'certificate':
        return buildCertificateShowcaseScene(certificateMeta);
    }
  }, [kind, certificateMeta?.recipient, certificateMeta?.domain, certificateMeta?.certId]);

  return (
    <div className={`relative w-full rounded-2xl vi-navy-stage border border-sky-400/20 overflow-hidden ${className}`}>
      <ThreeViewport
        setupScene={sceneBuilder}
        fallback={<FallbackPanel kind={kind} />}
        ariaLabel={ariaLabel}
        fov={38}
        cameraPosition={[0, 0.25, 7.2]}
        sceneVersionKey={`${kind}-${certificateMeta?.certId || 'default'}`}
      />
    </div>
  );
};

export default Section3DShowcase;
