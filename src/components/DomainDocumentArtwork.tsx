import React, { useEffect, useState } from 'react';
import { QrCode } from 'lucide-react';
import { DocumentEmblemKey, DocumentPatternStyle } from '../types';
import { getSafeThemeColor } from '../utils/domainDocumentThemes';
import { buildVerificationUrl, generateQrCodeDataUrl } from '../utils/documentPdfGenerator';

export const DomainEmblemArt: React.FC<{
  emblemKey: DocumentEmblemKey;
  primaryColor: string;
  secondaryColor: string;
  className?: string;
}> = ({ emblemKey, primaryColor, secondaryColor, className = 'w-12 h-12' }) => {
  const p = getSafeThemeColor(primaryColor, '#0A66C2');
  const s = getSafeThemeColor(secondaryColor, '#06B6D4');

  const renderShape = () => {
    switch (emblemKey) {
      case 'ai_brain':
        return (
          <>
            <circle cx="32" cy="32" r="24" fill={p} fillOpacity={0.08} stroke={p} strokeWidth="1.8" />
            <circle cx="20" cy="24" r="3.5" fill={p} />
            <circle cx="44" cy="24" r="3.5" fill={s} />
            <circle cx="32" cy="17" r="3.5" fill={s} />
            <circle cx="32" cy="33" r="4.5" fill={p} />
            <circle cx="21" cy="43" r="3.5" fill={s} />
            <circle cx="43" cy="43" r="3.5" fill={p} />
            <path
              d="M20 24 L32 17 L44 24 L32 33 L20 24 M21 43 L32 33 L43 43 M32 17 L32 33"
              stroke={p}
              strokeWidth="1.6"
              strokeLinecap="round"
              fill="none"
            />
          </>
        );
      case 'web_browser':
        return (
          <>
            <rect x="10" y="14" width="44" height="36" rx="5" fill={p} fillOpacity={0.07} stroke={p} strokeWidth="2" />
            <line x1="10" y1="23" x2="54" y2="23" stroke={p} strokeWidth="1.8" />
            <circle cx="16" cy="18.5" r="1.8" fill={s} />
            <circle cx="21" cy="18.5" r="1.8" fill={p} />
            <path
              d="M24 31 L18 36 L24 41 M40 31 L46 36 L40 41 M34 29 L30 43"
              stroke={p}
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </>
        );
      case 'data_chart':
        return (
          <>
            <rect x="10" y="12" width="44" height="40" rx="5" fill={p} fillOpacity={0.06} stroke={p} strokeWidth="1.8" />
            <rect x="17" y="34" width="6" height="12" rx="1.5" fill={p} />
            <rect x="27" y="26" width="6" height="20" rx="1.5" fill={s} />
            <rect x="37" y="20" width="6" height="26" rx="1.5" fill={p} />
            <path d="M16 28 L28 21 L44 16" stroke={s} strokeWidth="2" fill="none" strokeLinecap="round" />
          </>
        );
      case 'cyber_shield':
        return (
          <>
            <path
              d="M32 10 L50 17 V31 C50 42 42 50 32 54 C22 50 14 42 14 31 V17 Z"
              fill={p}
              fillOpacity={0.09}
              stroke={p}
              strokeWidth="2"
            />
            <path
              d="M32 16 L44 21 V31 C44 39 38 44.5 32 47.5 C26 44.5 20 39 20 31 V21 Z"
              fill="none"
              stroke={s}
              strokeWidth="1.5"
            />
            <path d="M26 32 L30 36 L39 27" stroke={p} strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </>
        );
      case 'mobile_app':
        return (
          <>
            <rect x="20" y="9" width="24" height="46" rx="5" fill={p} fillOpacity={0.08} stroke={p} strokeWidth="2" />
            <rect x="24" y="16" width="16" height="28" rx="2" fill="none" stroke={s} strokeWidth="1.5" />
            <circle cx="32" cy="49" r="2" fill={p} />
            <path d="M27 25 H37 M27 31 H34" stroke={p} strokeWidth="2" strokeLinecap="round" />
          </>
        );
      case 'ui_layers':
        return (
          <>
            <polygon points="32,12 52,22 32,32 12,22" fill={p} fillOpacity={0.14} stroke={p} strokeWidth="1.8" />
            <polyline points="12,32 32,42 52,32" fill="none" stroke={s} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <polyline points="12,41 32,51 52,41" fill="none" stroke={p} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </>
        );
      case 'biz_trend':
        return (
          <>
            <circle cx="32" cy="32" r="23" fill={p} fillOpacity={0.07} stroke={p} strokeWidth="1.6" />
            <polyline points="16,40 26,30 34,35 47,20" fill="none" stroke={p} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            <polyline points="39,20 47,20 47,28" fill="none" stroke={s} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </>
        );
      case 'cloud_cluster':
        return (
          <>
            <path
              d="M21 44 H44 C49.5 44 53 40 53 35 C53 30.5 49.5 27 45 26.5 C43.5 19.5 37.5 15 30.5 15 C22.8 15 16.5 21 16.5 28.5 C12.5 29.5 10 33 10 37 C10 41.2 13.8 44 21 44 Z"
              fill={p}
              fillOpacity={0.1}
              stroke={p}
              strokeWidth="2"
            />
            <circle cx="24" cy="34" r="2.5" fill={s} />
            <circle cx="32" cy="34" r="2.5" fill={p} />
            <circle cx="40" cy="34" r="2.5" fill={s} />
          </>
        );
      case 'iot_antenna':
        return (
          <>
            <circle cx="32" cy="36" r="5" fill={p} />
            <path d="M22 27 A14 14 0 0 1 42 27 M16 21 A22 22 0 0 1 48 21" fill="none" stroke={s} strokeWidth="2" strokeLinecap="round" />
            <line x1="32" y1="41" x2="32" y2="53" stroke={p} strokeWidth="2.2" strokeLinecap="round" />
            <line x1="23" y1="53" x2="41" y2="53" stroke={p} strokeWidth="2" strokeLinecap="round" />
          </>
        );
      case 'marketing_signal':
        return (
          <>
            <circle cx="32" cy="32" r="21" fill="none" stroke={p} strokeWidth="1.6" strokeDasharray="4 3" />
            <circle cx="32" cy="32" r="13" fill={p} fillOpacity={0.08} stroke={s} strokeWidth="1.8" />
            <circle cx="32" cy="32" r="5" fill={p} />
            <line x1="32" y1="32" x2="49" y2="15" stroke={s} strokeWidth="2.2" strokeLinecap="round" />
          </>
        );
      case 'eng_gears':
        return (
          <>
            <rect x="13" y="13" width="38" height="38" rx="7" fill={p} fillOpacity={0.07} stroke={p} strokeWidth="1.8" />
            <circle cx="32" cy="32" r="10" fill="none" stroke={p} strokeWidth="2.4" />
            <circle cx="32" cy="32" r="4" fill={s} />
            <path d="M32 16 V21 M32 43 V48 M16 32 H21 M43 32 H48" stroke={p} strokeWidth="2.4" strokeLinecap="round" />
          </>
        );
      case 'python_shell':
        return (
          <>
            <rect x="11" y="14" width="42" height="36" rx="6" fill={p} fillOpacity={0.08} stroke={p} strokeWidth="2" />
            <polyline points="19,26 26,32 19,38" fill="none" stroke={p} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            <line x1="30" y1="38" x2="44" y2="38" stroke={s} strokeWidth="2.6" strokeLinecap="round" />
          </>
        );
      case 'java_core':
        return (
          <>
            <polygon points="32,10 51,21 51,43 32,54 13,43 13,21" fill={p} fillOpacity={0.08} stroke={p} strokeWidth="2" />
            <polygon points="32,18 44,25 44,39 32,46 20,39 20,25" fill="none" stroke={s} strokeWidth="1.8" />
            <circle cx="32" cy="32" r="4.5" fill={p} />
          </>
        );
      case 'db_cylinder':
        return (
          <>
            <ellipse cx="32" cy="18" rx="17" ry="6.5" fill={p} fillOpacity={0.14} stroke={p} strokeWidth="2" />
            <path
              d="M15 18 V44 C15 47.6 22.6 50.5 32 50.5 C41.4 50.5 49 47.6 49 44 V18"
              fill={p}
              fillOpacity={0.05}
              stroke={p}
              strokeWidth="2"
            />
            <path d="M15 31 C15 34.6 22.6 37.5 32 37.5 C41.4 37.5 49 34.6 49 31" fill="none" stroke={s} strokeWidth="1.8" />
          </>
        );
      case 'chain_cube':
        return (
          <>
            <polygon points="32,11 49,21 49,43 32,53 15,43 15,21" fill={p} fillOpacity={0.08} stroke={p} strokeWidth="2" />
            <path d="M15 21 L32 31 L49 21 M32 31 V53" fill="none" stroke={s} strokeWidth="2" />
          </>
        );
      case 'graphic_pen':
        return (
          <>
            <circle cx="32" cy="32" r="22" fill={p} fillOpacity={0.07} stroke={p} strokeWidth="1.6" />
            <path d="M32 14 L44 34 L37 48 H27 L20 34 Z" fill="none" stroke={p} strokeWidth="2" strokeLinejoin="round" />
            <circle cx="32" cy="32" r="3.5" fill={s} />
            <line x1="32" y1="14" x2="32" y2="28" stroke={s} strokeWidth="1.8" />
          </>
        );
      case 'media_aperture':
        return (
          <>
            <circle cx="32" cy="32" r="22" fill={p} fillOpacity={0.08} stroke={p} strokeWidth="2" />
            <circle cx="32" cy="32" r="9" fill="none" stroke={s} strokeWidth="2" />
            <polygon points="29,28 38,32 29,36" fill={p} />
          </>
        );
      case 'fintech_vault':
        return (
          <>
            <rect x="13" y="13" width="38" height="38" rx="8" fill={p} fillOpacity={0.08} stroke={p} strokeWidth="2" />
            <circle cx="32" cy="32" r="12" fill="none" stroke={s} strokeWidth="2" />
            <line x1="32" y1="24" x2="32" y2="40" stroke={p} strokeWidth="2.2" strokeLinecap="round" />
            <line x1="25" y1="32" x2="39" y2="32" stroke={p} strokeWidth="2.2" strokeLinecap="round" />
          </>
        );
      case 'hr_network':
        return (
          <>
            <circle cx="32" cy="22" r="5" fill={p} />
            <circle cx="19" cy="40" r="4" fill={s} />
            <circle cx="45" cy="40" r="4" fill={s} />
            <path d="M23 48 C23 41 41 41 41 48 M32 27 V38 M23 38 L32 33 L41 38" stroke={p} strokeWidth="1.8" fill="none" strokeLinecap="round" />
          </>
        );
      case 'startup_rocket':
        return (
          <>
            <path d="M32 12 C40 20 42 31 38 42 H26 C22 31 24 20 32 12 Z" fill={p} fillOpacity={0.1} stroke={p} strokeWidth="2" />
            <circle cx="32" cy="27" r="3.5" fill={s} />
            <path d="M26 42 L21 48 M38 42 L43 48 M32 45 V53" stroke={s} strokeWidth="2" strokeLinecap="round" />
          </>
        );
      case 'ece_chip':
      default:
        return (
          <>
            <rect x="20" y="20" width="24" height="24" rx="4" fill={p} fillOpacity={0.1} stroke={p} strokeWidth="2" />
            <rect x="26" y="26" width="12" height="12" rx="2" fill={s} />
            <path
              d="M26 12 V20 M32 12 V20 M38 12 V20 M26 44 V52 M32 44 V52 M38 44 V52 M12 26 H20 M12 32 H20 M12 38 H20 M44 26 H52 M44 32 H52 M44 38 H52"
              stroke={p}
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </>
        );
    }
  };

  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      {renderShape()}
    </svg>
  );
};

export const DomainPatternArt: React.FC<{
  patternStyle: DocumentPatternStyle;
  primaryColor: string;
  secondaryColor: string;
  className?: string;
}> = ({ patternStyle, primaryColor, secondaryColor, className = 'w-full h-full' }) => {
  const p = getSafeThemeColor(primaryColor, '#0A66C2');
  const s = getSafeThemeColor(secondaryColor, '#06B6D4');

  const renderPattern = () => {
    switch (patternStyle) {
      case 'neural_mesh':
        return (
          <>
            <g stroke={p} strokeOpacity={0.16} strokeWidth="1.2" fill="none">
              <path d="M40 40 L180 95 L320 35 L480 110 L650 45 L760 120" />
              <path d="M80 180 L210 120 L380 190 L550 115 L720 185" />
              <line x1="180" y1="95" x2="210" y2="120" />
              <line x1="320" y1="35" x2="380" y2="190" />
              <line x1="480" y1="110" x2="550" y2="115" />
            </g>
            <g fill={s} fillOpacity={0.28}>
              <circle cx="180" cy="95" r="4" />
              <circle cx="320" cy="35" r="4" />
              <circle cx="480" cy="110" r="5" />
              <circle cx="650" cy="45" r="4" />
              <circle cx="210" cy="120" r="4" />
              <circle cx="550" cy="115" r="4" />
            </g>
          </>
        );
      case 'security_circuit':
        return (
          <>
            <g stroke={p} strokeOpacity={0.16} strokeWidth="1.4" fill="none">
              <path d="M20 40 H140 L170 70 H310 L340 40 H490" />
              <path d="M520 180 H640 L670 140 H780" />
              <path d="M60 160 H220 L250 130 H390" />
              <rect x="650" y="28" width="84" height="84" rx="12" stroke={s} strokeOpacity={0.22} />
            </g>
            <g fill={s} fillOpacity={0.25}>
              <circle cx="140" cy="40" r="3.5" />
              <circle cx="310" cy="70" r="3.5" />
              <circle cx="490" cy="40" r="3.5" />
              <circle cx="220" cy="160" r="3.5" />
              <circle cx="670" cy="140" r="3.5" />
            </g>
          </>
        );
      case 'analytics_bars':
        return (
          <>
            <g fill={p} fillOpacity={0.11}>
              <rect x="520" y="130" width="22" height="75" rx="3" />
              <rect x="554" y="95" width="22" height="110" rx="3" />
              <rect x="588" y="65" width="22" height="140" rx="3" />
              <rect x="622" y="110" width="22" height="95" rx="3" />
              <rect x="656" y="42" width="22" height="163" rx="3" />
            </g>
            <polyline points="495,155 565,112 605,82 640,118 710,50" fill="none" stroke={s} strokeOpacity={0.28} strokeWidth="2.5" />
          </>
        );
      case 'cloud_topology':
        return (
          <g stroke={p} strokeOpacity={0.16} strokeWidth="1.4" fill="none">
            <ellipse cx="640" cy="110" rx="95" ry="42" />
            <ellipse cx="640" cy="110" rx="55" ry="24" stroke={s} strokeOpacity={0.26} />
            <path d="M100 180 Q240 90 420 150 T740 70" strokeDasharray="5 5" />
          </g>
        );
      case 'code_grid':
        return (
          <g stroke={p} strokeOpacity={0.14} strokeWidth="1.2" fill="none">
            <rect x="530" y="26" width="230" height="150" rx="10" />
            <line x1="530" y1="54" x2="760" y2="54" />
            <line x1="556" y1="80" x2="680" y2="80" stroke={s} strokeOpacity={0.28} strokeWidth="3" />
            <line x1="556" y1="102" x2="720" y2="102" strokeWidth="2" />
            <line x1="556" y1="124" x2="640" y2="124" stroke={s} strokeOpacity={0.24} strokeWidth="2.5" />
            <line x1="556" y1="146" x2="700" y2="146" strokeWidth="2" />
          </g>
        );
      case 'blockchain_hex':
        return (
          <g stroke={p} strokeOpacity={0.17} strokeWidth="1.4" fill="none">
            <polygon points="620,30 660,52 660,96 620,118 580,96 580,52" />
            <polygon points="700,74 740,96 740,140 700,162 660,140 660,96" stroke={s} strokeOpacity={0.25} />
            <polygon points="620,118 660,140 660,184 620,206 580,184 580,140" />
          </g>
        );
      case 'signal_waveform':
      case 'iot_waves':
        return (
          <g fill="none" strokeWidth="2">
            <path d="M0 120 Q50 50 100 120 T200 120 T300 120 T400 120 T500 120 T600 120 T700 120 T800 120" stroke={p} strokeOpacity={0.16} />
            <path d="M0 140 Q50 85 100 140 T200 140 T300 140 T400 140 T500 140 T600 140 T700 140 T800 140" stroke={s} strokeOpacity={0.22} />
          </g>
        );
      case 'typography_prism':
      case 'bezier_geometry':
        return (
          <g stroke={p} strokeOpacity={0.16} strokeWidth="1.5" fill="none">
            <path d="M480 210 C540 40 640 200 760 35" />
            <circle cx="560" cy="85" r="46" stroke={s} strokeOpacity={0.22} />
            <polygon points="680,45 755,175 605,175" fill={p} fillOpacity={0.06} />
          </g>
        );
      default:
        return (
          <g stroke={p} strokeOpacity={0.14} strokeWidth="1.2" fill="none">
            <path d="M40 45 H760 M40 95 H760 M40 145 H760 M40 195 H760" strokeDasharray="3 6" />
            <circle cx="670" cy="115" r="68" stroke={s} strokeOpacity={0.22} strokeWidth="2" />
            <circle cx="670" cy="115" r="42" stroke={p} strokeOpacity={0.18} />
          </g>
        );
    }
  };

  return (
    <svg viewBox="0 0 800 240" preserveAspectRatio="xMidYMid slice" className={className} aria-hidden="true">
      {renderPattern()}
    </svg>
  );
};

export const DocumentQrBadge: React.FC<{
  documentId: string;
  primaryColor?: string;
  sizePx?: number;
}> = ({ documentId, primaryColor = '#0F172A', sizePx = 88 }) => {
  const [qrUrl, setQrUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    const verificationUrl = buildVerificationUrl(documentId);
    generateQrCodeDataUrl(verificationUrl, primaryColor)
      .then((url) => {
        if (active) setQrUrl(url);
      })
      .catch(() => {
        if (active) setQrUrl('');
      });
    return () => {
      active = false;
    };
  }, [documentId, primaryColor]);

  if (!qrUrl) {
    return (
      <div
        style={{ width: sizePx, height: sizePx }}
        className="rounded-lg border border-slate-200 bg-white flex items-center justify-center text-slate-400"
      >
        <QrCode className="w-7 h-7" />
      </div>
    );
  }

  return (
    <img
      src={qrUrl}
      alt={`QR verification code for ${documentId}`}
      width={sizePx}
      height={sizePx}
      className="rounded-lg border border-slate-200 bg-white p-1 block"
    />
  );
};
