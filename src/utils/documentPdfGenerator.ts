import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import { IssuedDocumentRecord } from '../types';
import { getSafeThemeColor } from './domainDocumentThemes';
import { buildDomainEmblemSvgString, buildDomainPatternSvgString } from './documentArtworkSvg';
import { getDocumentTypeLabel } from './documentSecurity';

function hexToRgb(hex: string): [number, number, number] {
  const clean = getSafeThemeColor(hex, '#0A66C2').slice(1);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

async function svgStringToPngDataUrl(
  svgString: string,
  pixelWidth: number,
  pixelHeight: number
): Promise<string | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  try {
    const encoded = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;
    const img = new Image();
    const loaded = await new Promise<boolean>((resolve) => {
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = encoded;
    });
    if (!loaded) return null;
    const canvas = document.createElement('canvas');
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, pixelWidth, pixelHeight);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

async function loadOfficialLogoIconDataUrl(): Promise<string | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const loaded = await new Promise<boolean>((resolve) => {
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = '/favicon.png';
    });
    if (!loaded || !img.naturalWidth) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, 256, 256);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

export async function generateQrCodeDataUrl(verificationUrl: string, darkHex = '#0F172A'): Promise<string> {
  return QRCode.toDataURL(verificationUrl, {
    width: 240,
    margin: 1,
    color: {
      dark: getSafeThemeColor(darkHex, '#0F172A'),
      light: '#FFFFFF',
    },
  });
}

export function buildVerificationUrl(documentId: string): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/?verify=${encodeURIComponent(documentId)}`;
  }
  return `https://virintern.org/?verify=${encodeURIComponent(documentId)}`;
}

export async function downloadVirInternDocumentPdf(docRecord: IssuedDocumentRecord): Promise<string> {
  const snap = docRecord.templateSnapshot;
  const theme = snap.theme;
  const primaryRgb = hexToRgb(theme.primaryColor);
  const secondaryRgb = hexToRgb(theme.secondaryColor);
  const tintRgb = hexToRgb(theme.surfaceTint);

  const verifyUrl = buildVerificationUrl(docRecord.documentId);
  const qrDataUrl = await generateQrCodeDataUrl(verifyUrl, theme.primaryColor);
  const emblemPng = await svgStringToPngDataUrl(
    buildDomainEmblemSvgString(theme.emblemKey, theme.primaryColor, theme.secondaryColor, 160),
    160,
    160
  );
  const patternPng = await svgStringToPngDataUrl(
    buildDomainPatternSvgString(theme.patternStyle, theme.primaryColor, theme.secondaryColor, 900, 220),
    900,
    220
  );

  if (docRecord.documentType === 'offer_letter') {
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = 210;
    const pageH = 297;
    const margin = 16;

    // Top domain banner accent bar & subtle tinted header panel
    pdf.setFillColor(...tintRgb);
    pdf.rect(0, 0, pageW, 48, 'F');
    pdf.setFillColor(...primaryRgb);
    pdf.rect(0, 0, pageW, 3.5, 'F');

    if (patternPng) {
      pdf.addImage(patternPng, 'PNG', 0, 3.5, pageW, 44.5);
    }

    // VirIntern Official Brand Emblem & Title
    const brandIconPng = await loadOfficialLogoIconDataUrl();
    if (brandIconPng) {
      pdf.addImage(brandIconPng, 'PNG', margin, 12, 13, 13);
    } else {
      pdf.setFillColor(...primaryRgb);
      pdf.roundedRect(margin, 12, 13, 13, 2.5, 2.5, 'F');
    }

    pdf.setTextColor(15, 23, 42);
    pdf.setFontSize(18);
    pdf.text('VirIntern', margin + 17, 18);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(71, 85, 105);
    pdf.text('AI-POWERED INTERNSHIP & TALENT CREDENTIALING PLATFORM', margin + 17, 23);

    // Top-right Domain Emblem & Document ID
    if (emblemPng) {
      pdf.addImage(emblemPng, 'PNG', pageW - margin - 18, 9, 16, 16);
    }
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(...primaryRgb);
    pdf.text(theme.badgeText || docRecord.domainName.toUpperCase(), pageW - margin, 32, { align: 'right' });
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text(`ID: ${docRecord.documentId}`, pageW - margin, 37.5, { align: 'right' });
    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(71, 85, 105);
    pdf.text(`Issued: ${docRecord.issueDate} · Template v${docRecord.templateVersion}`, pageW - margin, 42.5, { align: 'right' });

    // Divider line
    pdf.setDrawColor(...primaryRgb);
    pdf.setLineWidth(0.6);
    pdf.line(margin, 48, pageW - margin, 48);

    // Letter Headline
    let y = 60;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(15);
    pdf.setTextColor(...primaryRgb);
    pdf.text(snap.headline.toUpperCase(), margin, y);
    y += 5.5;
    if (snap.subheadline) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(9.5);
      pdf.setTextColor(71, 85, 105);
      pdf.text(snap.subheadline, margin, y);
      y += 6;
    }

    // Salutation + Intro
    y += 4;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(10.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text(`Dear ${docRecord.studentName},`, margin, y);
    y += 6;

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(10);
    pdf.setTextColor(30, 41, 59);
    const introLines = pdf.splitTextToSize(snap.introText, pageW - margin * 2);
    pdf.text(introLines, margin, y);
    y += introLines.length * 5 + 4;

    // Structured Appointment Summary Box
    pdf.setFillColor(...tintRgb);
    pdf.setDrawColor(...secondaryRgb);
    pdf.setLineWidth(0.35);
    pdf.roundedRect(margin, y, pageW - margin * 2, 40, 2.5, 2.5, 'FD');

    const col1X = margin + 5;
    const col2X = margin + 92;
    pdf.setFontSize(8);
    pdf.setTextColor(100, 116, 139);
    pdf.text('INTERN FULL NAME', col1X, y + 7);
    pdf.text('STUDENT IDENTIFIER', col2X, y + 7);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(10);
    pdf.setTextColor(15, 23, 42);
    pdf.text(docRecord.studentName, col1X, y + 12.5);
    pdf.setFont('courier', 'bold');
    pdf.text(docRecord.studentIdentifier, col2X, y + 12.5);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(100, 116, 139);
    pdf.text('INTERNSHIP DOMAIN', col1X, y + 20.5);
    pdf.text('APPOINTED ROLE / TITLE', col2X, y + 20.5);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(...primaryRgb);
    pdf.text(docRecord.domainName.slice(0, 40), col1X, y + 26);
    pdf.setTextColor(15, 23, 42);
    pdf.text(docRecord.roleTitle.slice(0, 42), col2X, y + 26);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(100, 116, 139);
    pdf.text('DURATION & DATES', col1X, y + 32.5);
    pdf.text('PROGRAM FORMAT', col2X, y + 32.5);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9);
    pdf.setTextColor(15, 23, 42);
    pdf.text(`${docRecord.startDate} to ${docRecord.endDate} (${docRecord.durationLabel})`, col1X, y + 37.5);
    pdf.text('Virtual · 5 Sequential Milestones', col2X, y + 37.5);

    y += 48;

    // Body Paragraph
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(10);
    pdf.setTextColor(30, 41, 59);
    const bodyLines = pdf.splitTextToSize(snap.bodyText, pageW - margin * 2);
    pdf.text(bodyLines, margin, y);
    y += bodyLines.length * 5 + 6;

    // Terms & Conditions
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(10);
    pdf.setTextColor(...primaryRgb);
    pdf.text(snap.termsOrCitation || 'Program Terms & Covenants', margin, y);
    y += 5.5;

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.setTextColor(51, 65, 85);
    snap.termsList.slice(0, 5).forEach((term, idx) => {
      const lines = pdf.splitTextToSize(`${idx + 1}. ${term}`, pageW - margin * 2 - 4);
      pdf.text(lines, margin + 2, y);
      y += lines.length * 4.5 + 1.5;
    });

    // Signatory & QR Verification Footer
    const footerY = pageH - 54;
    pdf.setDrawColor(203, 213, 225);
    pdf.setLineWidth(0.35);
    pdf.line(margin, footerY - 4, pageW - margin, footerY - 4);

    pdf.setFont('times', 'italic');
    pdf.setFontSize(15);
    pdf.setTextColor(...primaryRgb);
    pdf.text(snap.signatoryName, margin, footerY + 7);
    pdf.setDrawColor(...primaryRgb);
    pdf.line(margin, footerY + 10, margin + 62, footerY + 10);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9);
    pdf.setTextColor(15, 23, 42);
    pdf.text(snap.signatoryName, margin, footerY + 15);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(71, 85, 105);
    pdf.text(snap.signatoryTitle, margin, footerY + 19.5);
    pdf.text(snap.signatoryDepartment, margin, footerY + 24);

    // QR Code Block bottom-right
    pdf.addImage(qrDataUrl, 'PNG', pageW - margin - 26, footerY, 26, 26);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.5);
    pdf.setTextColor(...primaryRgb);
    pdf.text('SCAN TO VERIFY AUTHENTICITY', pageW - margin - 29, footerY + 10, { align: 'right' });
    pdf.setFont('courier', 'normal');
    pdf.setFontSize(7);
    pdf.setTextColor(71, 85, 105);
    pdf.text(docRecord.documentId, pageW - margin - 29, footerY + 14.5, { align: 'right' });
    pdf.text(`Status: ${docRecord.status.toUpperCase()}`, pageW - margin - 29, footerY + 19, { align: 'right' });

    // Bottom Strip
    pdf.setFillColor(...primaryRgb);
    pdf.rect(0, pageH - 6, pageW, 6, 'F');

    const fileName = `VirIntern-Offer-Letter-${docRecord.documentId}.pdf`;
    pdf.save(fileName);
    return fileName;
  }

  // LANDSCAPE CERTIFICATE PDF (Completion or Appreciation)
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = 297;
  const pageH = 210;

  // Crisp archival white + domain border frame
  pdf.setFillColor(255, 255, 255);
  pdf.rect(0, 0, pageW, pageH, 'F');

  // Subtle top/bottom domain tint bands
  pdf.setFillColor(...tintRgb);
  pdf.rect(10, 10, pageW - 20, 40, 'F');
  if (patternPng) {
    pdf.addImage(patternPng, 'PNG', 10, 10, pageW - 20, 40);
  }

  // Outer institutional frame + inner hairline
  pdf.setDrawColor(...primaryRgb);
  pdf.setLineWidth(2.2);
  pdf.rect(8, 8, pageW - 16, pageH - 16);
  pdf.setDrawColor(...secondaryRgb);
  pdf.setLineWidth(0.5);
  pdf.rect(11.5, 11.5, pageW - 23, pageH - 23);

  // Header VirIntern Official Lockup & Domain Emblem
  const certBrandIconPng = await loadOfficialLogoIconDataUrl();
  if (certBrandIconPng) {
    pdf.addImage(certBrandIconPng, 'PNG', 20, 18, 13, 13);
  } else {
    pdf.setFillColor(...primaryRgb);
    pdf.roundedRect(20, 18, 13, 13, 2.5, 2.5, 'F');
  }

  pdf.setTextColor(15, 23, 42);
  pdf.setFontSize(16);
  pdf.text('VirIntern', 36.5, 24);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(71, 85, 105);
  pdf.text('OFFICIAL CREDENTIALING AUTHORITY', 36.5, 29);

  if (emblemPng) {
    pdf.addImage(emblemPng, 'PNG', pageW - 44, 15.5, 22, 22);
  }
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.setTextColor(...primaryRgb);
  pdf.text(theme.badgeText || docRecord.domainName.toUpperCase(), pageW - 48, 24, { align: 'right' });
  pdf.setFont('courier', 'bold');
  pdf.setTextColor(15, 23, 42);
  pdf.text(docRecord.documentId, pageW - 48, 29, { align: 'right' });

  // Center Title
  const certTitle =
    docRecord.documentType === 'appreciation_certificate'
      ? 'CERTIFICATE OF APPRECIATION'
      : snap.headline.toUpperCase();
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11);
  pdf.setTextColor(...primaryRgb);
  pdf.text(certTitle, pageW / 2, 62, { align: 'center' });

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.setTextColor(100, 116, 139);
  pdf.text(snap.introText || 'This credential proudly certifies that', pageW / 2, 71, { align: 'center' });

  // Student Name in Serif
  pdf.setFont('times', 'bold');
  pdf.setFontSize(30);
  pdf.setTextColor(15, 23, 42);
  pdf.text(docRecord.studentName, pageW / 2, 86, { align: 'center' });

  // Hairline underline under student name
  pdf.setDrawColor(...secondaryRgb);
  pdf.setLineWidth(0.6);
  pdf.line(pageW / 2 - 65, 90, pageW / 2 + 65, 90);

  // Domain citation text
  const citationBody = `${snap.bodyText} ${docRecord.domainName} (${docRecord.roleTitle}) from ${docRecord.startDate} to ${docRecord.completionDate || docRecord.endDate} (${docRecord.durationLabel}).`;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10.5);
  pdf.setTextColor(51, 65, 85);
  const certLines = pdf.splitTextToSize(citationBody, 220);
  pdf.text(certLines, pageW / 2, 100, { align: 'center' });

  // Subheadline / Honors ribbon
  pdf.setFillColor(...tintRgb);
  pdf.roundedRect(pageW / 2 - 90, 116, 180, 11, 2, 2, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(...primaryRgb);
  pdf.text(
    snap.termsOrCitation || snap.subheadline || '100% Verified Milestone Completion',
    pageW / 2,
    123,
    { align: 'center' }
  );

  // Footer Metadata + Signatory + QR Code
  const footY = 148;
  pdf.setDrawColor(226, 232, 240);
  pdf.setLineWidth(0.4);
  pdf.line(20, footY - 4, pageW - 20, footY - 4);

  // Signatory Left
  pdf.setFont('times', 'italic');
  pdf.setFontSize(16);
  pdf.setTextColor(...primaryRgb);
  pdf.text(snap.signatoryName, 24, footY + 12);
  pdf.setDrawColor(...primaryRgb);
  pdf.line(24, footY + 15, 92, footY + 15);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9);
  pdf.setTextColor(15, 23, 42);
  pdf.text(snap.signatoryName, 24, footY + 21);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(71, 85, 105);
  pdf.text(snap.signatoryTitle, 24, footY + 25.5);

  // Center Metadata Columns
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.setTextColor(100, 116, 139);
  pdf.text('CERTIFICATE ID', 112, footY + 6);
  pdf.text('ISSUE DATE', 112, footY + 18);
  pdf.text('GRADE & STATUS', 168, footY + 6);
  pdf.text('TEMPLATE VERSION', 168, footY + 18);

  pdf.setFont('courier', 'bold');
  pdf.setFontSize(9);
  pdf.setTextColor(15, 23, 42);
  pdf.text(docRecord.documentId, 112, footY + 11);
  pdf.setFont('helvetica', 'bold');
  pdf.text(docRecord.issueDate, 112, footY + 23);
  pdf.setTextColor(5, 118, 66);
  pdf.text(`${docRecord.grade || 'Distinction'} · ${docRecord.status.toUpperCase()}`, 168, footY + 11);
  pdf.setTextColor(15, 23, 42);
  pdf.text(`v${docRecord.templateVersion} (${getDocumentTypeLabel(docRecord.documentType).split(' ')[0]})`, 168, footY + 23);

  // QR Verification Right
  pdf.addImage(qrDataUrl, 'PNG', pageW - 49, footY + 1, 27, 27);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.setTextColor(...primaryRgb);
  pdf.text('SCAN TO VERIFY', pageW - 35.5, footY + 32, { align: 'center' });

  const fileName = `VirIntern-Certificate-${docRecord.documentId}.pdf`;
  pdf.save(fileName);
  return fileName;
}
