import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import type { AmbassadorDocumentRecord, AmbassadorProgramSettings } from '../types';
import { formatDocumentDisplayDate } from './ambassadorUtils';
import { VIRINTERN_LOGO_ICON_PATH } from '../components/VirInternLogo';

// Exact CR80 ISO/IEC 7810 ID-1 proportions: 85.6 × 54 mm
const CR80_WIDTH_MM = 85.6;
const CR80_HEIGHT_MM = 54;
// 300 DPI canvas resolution
const CARD_W = 1011;
const CARD_H = 638;

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function getInitials(name: string): string {
  const parts = String(name || 'VA')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'VA';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawTruncatedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number
) {
  const raw = String(text || '');
  if (ctx.measureText(raw).width <= maxWidth) {
    ctx.fillText(raw, x, y);
    return;
  }
  let out = raw;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  ctx.fillText(`${out}…`, x, y);
}

function drawGeometricBackground(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // Deep corporate navy base
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#08182E');
  bg.addColorStop(0.55, '#0B1F3A');
  bg.addColorStop(1, '#0F2C54');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle electric-blue radial glow accents
  const glow1 = ctx.createRadialGradient(w * 0.92, h * 0.1, 10, w * 0.92, h * 0.1, 340);
  glow1.addColorStop(0, 'rgba(10, 102, 194, 0.38)');
  glow1.addColorStop(1, 'rgba(10, 102, 194, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, w, h);

  const glow2 = ctx.createRadialGradient(w * 0.1, h * 0.92, 10, w * 0.1, h * 0.92, 280);
  glow2.addColorStop(0, 'rgba(56, 189, 248, 0.16)');
  glow2.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, w, h);

  // Fine architectural diagonal lines
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.045)';
  ctx.lineWidth = 1.5;
  for (let x = -h; x < w + h; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, h);
    ctx.lineTo(x + h * 0.72, 0);
    ctx.stroke();
  }
  ctx.restore();

  // Subtle geometric rings in top-right
  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.12)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(w - 50, 70, 150, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(w - 50, 70, 210, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Top electric-blue accent ribbon
  const ribbon = ctx.createLinearGradient(0, 0, w, 0);
  ribbon.addColorStop(0, '#0A66C2');
  ribbon.addColorStop(0.6, '#38BDF8');
  ribbon.addColorStop(1, '#0A66C2');
  ctx.fillStyle = ribbon;
  ctx.fillRect(0, 0, w, 12);
}

export async function renderIdCardFrontDataUrl(
  doc: AmbassadorDocumentRecord,
  photoUrlOverride?: string
): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to initialize canvas renderer.');

  // Rounded outer clip
  ctx.save();
  roundRectPath(ctx, 0, 0, CARD_W, CARD_H, 34);
  ctx.clip();

  drawGeometricBackground(ctx, CARD_W, CARD_H);

  // Inner subtle border frame
  roundRectPath(ctx, 18, 22, CARD_W - 36, CARD_H - 40, 24);
  ctx.strokeStyle = 'rgba(147, 197, 253, 0.18)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Load assets in parallel
  const [logoImg, photoImg, qrDataUrl] = await Promise.all([
    loadImage(VIRINTERN_LOGO_ICON_PATH),
    loadImage(photoUrlOverride || doc.photoUrl || ''),
    QRCode.toDataURL(doc.verificationUrl, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 220,
      color: { dark: '#0B1F3A', light: '#FFFFFF' },
    }).catch(() => null),
  ]);
  const qrImg = qrDataUrl ? await loadImage(qrDataUrl) : null;

  // Header brand lockup
  const logoBoxX = 48;
  const logoBoxY = 46;
  const logoBoxSize = 68;
  roundRectPath(ctx, logoBoxX, logoBoxY, logoBoxSize, logoBoxSize, 16);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.fill();
  if (logoImg) {
    ctx.drawImage(logoImg, logoBoxX + 9, logoBoxY + 9, logoBoxSize - 18, logoBoxSize - 18);
  } else {
    ctx.fillStyle = '#0B1F3A';
    ctx.font = '800 32px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('VI', logoBoxX + logoBoxSize / 2, logoBoxY + logoBoxSize / 2 + 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 34px Inter, Arial, sans-serif';
  ctx.fillText('VIRINTERN', 132, 76);

  ctx.fillStyle = '#7DD3FC';
  ctx.font = '700 18px Inter, Arial, sans-serif';
  ctx.fillText('STUDENT AMBASSADOR', 132, 104);

  // Top-right Official Digital ID badge
  const badgeW = 248;
  const badgeH = 42;
  const badgeX = CARD_W - 48 - badgeW;
  const badgeY = 58;
  roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 21);
  ctx.fillStyle = 'rgba(10, 102, 194, 0.32)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#E0F2FE';
  ctx.font = '700 14px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('OFFICIAL DIGITAL ID', badgeX + badgeW / 2, badgeY + 26);
  ctx.textAlign = 'left';

  // Horizontal divider under header
  const divGrad = ctx.createLinearGradient(48, 0, CARD_W - 48, 0);
  divGrad.addColorStop(0, 'rgba(56, 189, 248, 0.65)');
  divGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.14)');
  divGrad.addColorStop(1, 'rgba(56, 189, 248, 0.05)');
  ctx.fillStyle = divGrad;
  ctx.fillRect(48, 138, CARD_W - 96, 2);

  // Left: Profile Photo / Initials Frame
  const photoX = 48;
  const photoY = 172;
  const photoSize = 196;
  ctx.save();
  roundRectPath(ctx, photoX, photoY, photoSize, photoSize, 26);
  const photoRing = ctx.createLinearGradient(photoX, photoY, photoX + photoSize, photoY + photoSize);
  photoRing.addColorStop(0, '#38BDF8');
  photoRing.addColorStop(1, '#0A66C2');
  ctx.fillStyle = photoRing;
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, photoX + 5, photoY + 5, photoSize - 10, photoSize - 10, 22);
  ctx.clip();
  if (photoImg) {
    const scale = Math.max((photoSize - 10) / photoImg.width, (photoSize - 10) / photoImg.height);
    const dw = photoImg.width * scale;
    const dh = photoImg.height * scale;
    ctx.drawImage(photoImg, photoX + photoSize / 2 - dw / 2, photoY + photoSize / 2 - dh / 2, dw, dh);
  } else {
    const initGrad = ctx.createLinearGradient(photoX, photoY, photoX + photoSize, photoY + photoSize);
    initGrad.addColorStop(0, '#123866');
    initGrad.addColorStop(1, '#0A66C2');
    ctx.fillStyle = initGrad;
    ctx.fillRect(photoX + 5, photoY + 5, photoSize - 10, photoSize - 10);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 68px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(getInitials(doc.name), photoX + photoSize / 2, photoY + photoSize / 2 + 4);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
  ctx.restore();

  // Ambassador ID Pill directly beneath photo
  roundRectPath(ctx, 48, 392, 196, 54, 14);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.25)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#93C5FD';
  ctx.font = '700 12px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('AMBASSADOR ID', 146, 412);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 18px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(doc.ambassadorId, 146, 434);
  ctx.textAlign = 'left';

  // Middle: Identity & Academic Details
  const infoX = 278;
  const infoMaxW = 472;

  ctx.fillStyle = '#7DD3FC';
  ctx.font = '700 14px Inter, Arial, sans-serif';
  ctx.fillText((doc.designation || 'CAMPUS AMBASSADOR').toUpperCase(), infoX, 196);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 38px Inter, Arial, sans-serif';
  drawTruncatedText(ctx, doc.name, infoX, 240, infoMaxW);

  // Subtle accent bar under name
  ctx.fillStyle = '#38BDF8';
  ctx.fillRect(infoX, 258, 64, 4);

  const drawField = (label: string, value: string, y: number, w = infoMaxW) => {
    ctx.fillStyle = '#93C5FD';
    ctx.font = '700 12px Inter, Arial, sans-serif';
    ctx.fillText(label.toUpperCase(), infoX, y);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '600 20px Inter, Arial, sans-serif';
    drawTruncatedText(ctx, value || '—', infoX, y + 25, w);
  };

  drawField('College / Institution', doc.college, 296);
  drawField('Department / Branch', doc.department, 362);

  // Bottom Cohort & Validity row
  ctx.fillStyle = '#93C5FD';
  ctx.font = '700 12px Inter, Arial, sans-serif';
  ctx.fillText('COHORT', infoX, 430);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 18px Inter, Arial, sans-serif';
  drawTruncatedText(ctx, doc.cohortName || 'January–March 2027', infoX, 454, 240);

  ctx.fillStyle = '#93C5FD';
  ctx.font = '700 12px Inter, Arial, sans-serif';
  ctx.fillText('VALIDITY', infoX + 260, 430);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 17px Inter, Arial, sans-serif';
  drawTruncatedText(
    ctx,
    `${formatDocumentDisplayDate(doc.validFrom)} – ${formatDocumentDisplayDate(doc.validUntil)}`,
    infoX + 260,
    454,
    250
  );

  // Right: High-contrast QR Code verification panel
  const qrPanelSize = 180;
  const qrPanelX = CARD_W - 48 - qrPanelSize;
  const qrPanelY = 176;
  roundRectPath(ctx, qrPanelX, qrPanelY, qrPanelSize, qrPanelSize, 20);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  if (qrImg) {
    ctx.drawImage(qrImg, qrPanelX + 12, qrPanelY + 12, qrPanelSize - 24, qrPanelSize - 24);
  }
  ctx.fillStyle = '#BFDBFE';
  ctx.font = '700 12px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SCAN TO VERIFY', qrPanelX + qrPanelSize / 2, qrPanelY + qrPanelSize + 24);
  ctx.fillStyle = '#93C5FD';
  ctx.font = '600 11px Inter, Arial, sans-serif';
  ctx.fillText('virintern.in/verify-ambassador', qrPanelX + qrPanelSize / 2, qrPanelY + qrPanelSize + 44);
  ctx.textAlign = 'left';

  // Footer strip
  ctx.fillStyle = 'rgba(4, 13, 27, 0.72)';
  ctx.fillRect(0, CARD_H - 94, CARD_W, 94);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
  ctx.fillRect(0, CARD_H - 94, CARD_W, 1.5);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = '600 15px Inter, Arial, sans-serif';
  ctx.fillText(`Serial No: ${doc.serialNumber}`, 48, CARD_H - 48);

  ctx.fillStyle = '#7DD3FC';
  ctx.font = '700 16px Inter, Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('https://virintern.in', CARD_W - 48, CARD_H - 48);
  ctx.textAlign = 'left';

  // Subtle status watermark if revoked
  if (doc.status === 'revoked') {
    ctx.save();
    ctx.translate(CARD_W / 2, CARD_H / 2);
    ctx.rotate(-0.28);
    ctx.fillStyle = 'rgba(220, 38, 38, 0.18)';
    ctx.fillRect(-380, -48, 760, 96);
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.8)';
    ctx.lineWidth = 4;
    ctx.strokeRect(-380, -48, 760, 96);
    ctx.fillStyle = '#FCA5A5';
    ctx.font = '900 54px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('REVOKED', 0, 2);
    ctx.restore();
  }

  ctx.restore();
  return canvas.toDataURL('image/png', 1.0);
}

export async function renderIdCardBackDataUrl(doc: AmbassadorDocumentRecord): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to initialize canvas renderer.');

  ctx.save();
  roundRectPath(ctx, 0, 0, CARD_W, CARD_H, 34);
  ctx.clip();

  drawGeometricBackground(ctx, CARD_W, CARD_H);

  // Subtle inner border frame
  roundRectPath(ctx, 18, 22, CARD_W - 36, CARD_H - 40, 24);
  ctx.strokeStyle = 'rgba(147, 197, 253, 0.18)';
  ctx.lineWidth = 2;
  ctx.stroke();

  const [logoImg, qrDataUrl] = await Promise.all([
    loadImage(VIRINTERN_LOGO_ICON_PATH),
    QRCode.toDataURL(doc.verificationUrl, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 240,
      color: { dark: '#0B1F3A', light: '#FFFFFF' },
    }).catch(() => null),
  ]);
  const qrImg = qrDataUrl ? await loadImage(qrDataUrl) : null;

  // Header strip
  if (logoImg) {
    roundRectPath(ctx, 50, 48, 56, 56, 14);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.drawImage(logoImg, 57, 55, 42, 42);
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 30px Inter, Arial, sans-serif';
  ctx.fillText('VIRINTERN', 124, 76);
  ctx.fillStyle = '#7DD3FC';
  ctx.font = '700 15px Inter, Arial, sans-serif';
  ctx.fillText('STUDENT AMBASSADOR PROGRAM 2027', 124, 100);

  ctx.fillStyle = 'rgba(56, 189, 248, 0.45)';
  ctx.fillRect(50, 128, CARD_W - 100, 2);

  // Credential summary grid
  const drawRow = (label: string, value: string, x: number, y: number, w = 290, mono = false) => {
    ctx.fillStyle = '#93C5FD';
    ctx.font = '700 12px Inter, Arial, sans-serif';
    ctx.fillText(label.toUpperCase(), x, y);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = mono
      ? '800 22px ui-monospace, SFMono-Regular, Menlo, monospace'
      : '700 20px Inter, Arial, sans-serif';
    drawTruncatedText(ctx, value || '—', x, y + 28, w);
  };

  drawRow('Ambassador ID', doc.ambassadorId, 52, 168, 300, true);
  drawRow('Official Referral Code', doc.referralCode, 380, 168, 300, true);
  drawRow(
    'Program Validity',
    `${formatDocumentDisplayDate(doc.validFrom)} – ${formatDocumentDisplayDate(doc.validUntil)}`,
    52,
    252,
    340
  );
  drawRow('Official Portal', 'https://virintern.in', 420, 252, 260);
  drawRow('Document Serial Number', doc.serialNumber, 52, 336, 360, true);
  drawRow('Program Cohort', doc.cohortName || 'January–March 2027', 420, 336, 260);

  // QR block on right
  const qrSize = 186;
  const qrX = CARD_W - 52 - qrSize;
  const qrY = 166;
  roundRectPath(ctx, qrX, qrY, qrSize, qrSize, 20);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  if (qrImg) {
    ctx.drawImage(qrImg, qrX + 12, qrY + 12, qrSize - 24, qrSize - 24);
  }
  ctx.fillStyle = '#BFDBFE';
  ctx.font = '700 12px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('ONLINE VERIFICATION', qrX + qrSize / 2, qrY + qrSize + 24);
  ctx.textAlign = 'left';

  // Verification instructions box
  roundRectPath(ctx, 50, 412, CARD_W - 100, 74, 14);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.2)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#7DD3FC';
  ctx.font = '700 13px Inter, Arial, sans-serif';
  ctx.fillText('VERIFICATION INSTRUCTIONS', 70, 440);
  ctx.fillStyle = '#E2E8F0';
  ctx.font = '500 14px Inter, Arial, sans-serif';
  ctx.fillText(
    `Scan the QR code or visit https://virintern.in/verify-ambassador/${doc.ambassadorId} to verify active status.`,
    70,
    466
  );

  // Mandatory official disclaimer footer
  ctx.fillStyle = 'rgba(4, 13, 27, 0.8)';
  ctx.fillRect(0, CARD_H - 120, CARD_W, 120);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.35)';
  ctx.fillRect(0, CARD_H - 120, CARD_W, 1.5);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 14px Inter, Arial, sans-serif';
  ctx.fillText(
    'This card is an official digital identification issued solely for participation in the VirIntern',
    52,
    CARD_H - 76
  );
  ctx.fillText(
    'Student Ambassador Program. It is NOT a government-issued identity card or legal employment proof.',
    52,
    CARD_H - 52
  );
  ctx.fillStyle = '#7DD3FC';
  ctx.font = '700 14px Inter, Arial, sans-serif';
  ctx.fillText('VirIntern · Official Campus Leadership Network · https://virintern.in', 52, CARD_H - 22);

  if (doc.status === 'revoked') {
    ctx.save();
    ctx.translate(CARD_W / 2, CARD_H / 2);
    ctx.rotate(-0.28);
    ctx.fillStyle = 'rgba(220, 38, 38, 0.18)';
    ctx.fillRect(-380, -48, 760, 96);
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.8)';
    ctx.lineWidth = 4;
    ctx.strokeRect(-380, -48, 760, 96);
    ctx.fillStyle = '#FCA5A5';
    ctx.font = '900 54px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('REVOKED', 0, 2);
    ctx.restore();
  }

  ctx.restore();
  return canvas.toDataURL('image/png', 1.0);
}

function triggerDownload(dataUrl: string, filename: string) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/**
 * Downloads a crisp high-resolution PNG containing both Front and Back of the CR80 Digital ID Card.
 */
export async function downloadIdCardPng(
  doc: AmbassadorDocumentRecord,
  photoUrlOverride?: string
): Promise<void> {
  const [frontUrl, backUrl] = await Promise.all([
    renderIdCardFrontDataUrl(doc, photoUrlOverride),
    renderIdCardBackDataUrl(doc),
  ]);
  const [frontImg, backImg] = await Promise.all([loadImage(frontUrl), loadImage(backUrl)]);
  if (!frontImg || !backImg) {
    triggerDownload(frontUrl, `VirIntern-ID-${doc.ambassadorId}-front.png`);
    return;
  }

  // Corporate presentation sheet containing Front & Back at full 300 DPI clarity
  const pad = 64;
  const labelH = 38;
  const gap = 52;
  const sheet = document.createElement('canvas');
  sheet.width = CARD_W + pad * 2;
  sheet.height = CARD_H * 2 + pad * 2 + labelH * 2 + gap;
  const ctx = sheet.getContext('2d');
  if (!ctx) {
    triggerDownload(frontUrl, `VirIntern-ID-${doc.ambassadorId}-front.png`);
    return;
  }

  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  ctx.fillStyle = '#0B1F3A';
  ctx.font = '700 20px Inter, Arial, sans-serif';
  ctx.fillText('FRONT SIDE — CR80 (85.6 × 54 mm)', pad, pad - 14 + 28);
  ctx.drawImage(frontImg, pad, pad + labelH, CARD_W, CARD_H);

  const backTop = pad + labelH + CARD_H + gap;
  ctx.fillStyle = '#0B1F3A';
  ctx.font = '700 20px Inter, Arial, sans-serif';
  ctx.fillText('BACK SIDE — VERIFICATION & DISCLAIMER', pad, backTop - 14 + 28);
  ctx.drawImage(backImg, pad, backTop + labelH, CARD_W, CARD_H);

  triggerDownload(sheet.toDataURL('image/png', 1.0), `VirIntern-ID-${doc.ambassadorId}.png`);
}

/**
 * Downloads a 2-page PDF with exact CR80 physical dimensions (85.6 × 54 mm landscape).
 */
export async function downloadIdCardPdf(
  doc: AmbassadorDocumentRecord,
  photoUrlOverride?: string
): Promise<void> {
  const [frontUrl, backUrl] = await Promise.all([
    renderIdCardFrontDataUrl(doc, photoUrlOverride),
    renderIdCardBackDataUrl(doc),
  ]);

  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: [CR80_WIDTH_MM, CR80_HEIGHT_MM],
    compress: true,
  });

  pdf.addImage(frontUrl, 'PNG', 0, 0, CR80_WIDTH_MM, CR80_HEIGHT_MM);
  pdf.addPage([CR80_WIDTH_MM, CR80_HEIGHT_MM], 'landscape');
  pdf.addImage(backUrl, 'PNG', 0, 0, CR80_WIDTH_MM, CR80_HEIGHT_MM);
  pdf.save(`VirIntern-ID-${doc.ambassadorId}.pdf`);
}

/**
 * Downloads an Official A4 Appointment / Selection Letter PDF (210 × 297 mm).
 * Uses strictly real data and NO fake signatures, fabricated seals, or false legal claims.
 */
export async function downloadAppointmentLetterPdf(
  doc: AmbassadorDocumentRecord,
  settings?: Partial<AmbassadorProgramSettings>
): Promise<void> {
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageW = 210;
  const pageH = 297;
  const marginX = 20;
  const contentW = pageW - marginX * 2;

  const [logoImg, qrDataUrl] = await Promise.all([
    loadImage(VIRINTERN_LOGO_ICON_PATH),
    QRCode.toDataURL(doc.verificationUrl, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 160,
      color: { dark: '#0B1F3A', light: '#FFFFFF' },
    }).catch(() => null),
  ]);

  // Navy corporate header band
  pdf.setFillColor(11, 31, 58); // #0B1F3A
  pdf.rect(0, 0, pageW, 38, 'F');

  // Electric blue accent stripe
  pdf.setFillColor(10, 102, 194); // #0A66C2
  pdf.rect(0, 38, pageW, 2.5, 'F');

  // Logo badge in header
  if (logoImg) {
    try {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 128;
      const cx = c.getContext('2d');
      if (cx) {
        cx.fillStyle = '#FFFFFF';
        roundRectPath(cx, 0, 0, 128, 128, 24);
        cx.fill();
        cx.drawImage(logoImg, 16, 16, 96, 96);
        pdf.addImage(c.toDataURL('image/png'), 'PNG', marginX, 9, 20, 20);
      }
    } catch {}
  }

  pdf.setTextColor(255, 255, 255);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(18);
  pdf.text('VIRINTERN', marginX + 25, 18.5);

  pdf.setTextColor(125, 211, 252);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.text('OFFICIAL STUDENT AMBASSADOR APPOINTMENT LETTER', marginX + 25, 25.5);

  pdf.setTextColor(203, 213, 225);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.text(`Document No: ${doc.serialNumber}`, pageW - marginX, 17, { align: 'right' });
  pdf.text('https://virintern.in', pageW - marginX, 23, { align: 'right' });

  // Revoked banner if applicable
  let y = 52;
  if (doc.status === 'revoked') {
    pdf.setFillColor(254, 242, 242);
    pdf.setDrawColor(220, 38, 38);
    pdf.roundedRect(marginX, y - 5, contentW, 12, 2, 2, 'FD');
    pdf.setTextColor(185, 28, 28);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(10);
    pdf.text(
      `REVOKED DOCUMENT${doc.revokedReason ? ` — Reason: ${doc.revokedReason}` : ''}`,
      pageW / 2,
      y + 2.5,
      { align: 'center' }
    );
    y += 16;
  }

  // Date of Issue & Recipient
  pdf.setTextColor(71, 85, 105);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(9.5);
  pdf.text(`Date of Issue: ${formatDocumentDisplayDate(doc.issuedAt)}`, marginX, y);

  y += 10;
  pdf.setTextColor(15, 23, 42);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.text('To,', marginX, y);
  y += 5.5;
  pdf.setFontSize(11);
  pdf.text(doc.name, marginX, y);
  y += 5.5;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  pdf.setTextColor(51, 65, 85);
  pdf.text(doc.college, marginX, y);

  // Subject line box
  y += 10;
  pdf.setFillColor(240, 247, 255);
  pdf.setDrawColor(191, 219, 254);
  pdf.roundedRect(marginX, y, contentW, 11, 2, 2, 'FD');
  pdf.setTextColor(11, 31, 58);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.text('Subject: Appointment as VirIntern Student Ambassador.', marginX + 4, y + 7);
  y += 20;

  // Body greeting & opening
  pdf.setTextColor(30, 41, 59);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  pdf.text(`Dear ${doc.name},`, marginX, y);
  y += 7;

  const p1 =
    'We are pleased to welcome you to the VirIntern Student Ambassador Program 2027. Following the review and approval of your application, you have been officially appointed to represent VirIntern on your campus as part of our three-month campus leadership cohort.';
  const p1Lines = pdf.splitTextToSize(p1, contentW);
  pdf.text(p1Lines, marginX, y);
  y += p1Lines.length * 5.2 + 5;

  // Structured Details Block
  const detailsRows: Array<[string, string]> = [
    ['Ambassador Name', doc.name],
    ['Ambassador ID', doc.ambassadorId],
    ['Official Designation', doc.designation || 'Campus Ambassador'],
    ['College', doc.college],
    ['Department', doc.department || '—'],
    ['Program Cohort', doc.cohortName || 'January–March 2027'],
    ['Appointment Date', formatDocumentDisplayDate(doc.validFrom)],
    ['Program End Date', formatDocumentDisplayDate(doc.validUntil)],
    ['Referral Code', doc.referralCode],
  ];

  const boxH = detailsRows.length * 6.8 + 10;
  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(203, 213, 225);
  pdf.roundedRect(marginX, y, contentW, boxH, 2.5, 2.5, 'FD');

  // Accent left edge
  pdf.setFillColor(10, 102, 194);
  pdf.rect(marginX, y, 2.5, boxH, 'F');

  let ry = y + 8;
  detailsRows.forEach(([label, val]) => {
    pdf.setTextColor(71, 85, 105);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9);
    pdf.text(label, marginX + 6, ry);
    pdf.setTextColor(11, 31, 58);
    pdf.setFont('helvetica', label.includes('ID') || label.includes('Code') ? 'bold' : 'normal');
    pdf.text(String(val || '—'), marginX + 62, ry);
    ry += 6.8;
  });

  y += boxH + 10;

  // Program aim
  const p2 =
    'The VirIntern Student Ambassador Program aims to build a community of proactive student leaders who help peers discover practical virtual internships, career resources, and skill-building opportunities while developing communication, outreach, and leadership experience.';
  const p2Lines = pdf.splitTextToSize(p2, contentW);
  pdf.setTextColor(30, 41, 59);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  pdf.text(p2Lines, marginX, y);
  y += p2Lines.length * 5.2 + 6;

  // Expectations heading & bullet list
  pdf.setTextColor(11, 31, 58);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.text('Key Program Expectations:', marginX, y);
  y += 6;

  const bullets = [
    'Represent VirIntern ethically and professionally across your college campus and student communities.',
    'Share accurate information about VirIntern internships, programs, and official digital learning resources.',
    'Drive genuine student awareness and participation using your assigned Ambassador Referral Code.',
    'Submit verified campus outreach activities and feedback reports through the Ambassador Portal.',
    'Uphold VirIntern community guidelines — spam, misrepresentation, and self-referrals are strictly prohibited.',
  ];
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.setTextColor(51, 65, 85);
  bullets.forEach((item) => {
    const lines = pdf.splitTextToSize(item, contentW - 8);
    pdf.setFillColor(10, 102, 194);
    pdf.circle(marginX + 2.5, y - 1.2, 0.9, 'F');
    pdf.text(lines, marginX + 7, y);
    y += lines.length * 4.8 + 1.5;
  });

  y += 6;

  // Closing & configurable signature area (NO fake handwritten signature or seal)
  const signatoryName =
    doc.signatoryName || settings?.authorizedSignatoryName || 'Preetham B R';
  const signatoryTitle =
    doc.signatoryTitle || settings?.authorizedSignatoryTitle || 'CEO & Founder, VirIntern';
  const signatoryNote = doc.signatoryNote ?? settings?.authorizedSignatoryNote ?? '';

  pdf.setTextColor(30, 41, 59);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.text('Sincerely,', marginX, y);
  y += 14;

  // Blank official signature line (never a fabricated signature image)
  pdf.setDrawColor(148, 163, 184);
  pdf.setLineWidth(0.4);
  pdf.line(marginX, y, marginX + 64, y);
  y += 5;

  pdf.setTextColor(11, 31, 58);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.text('Authorized Representative', marginX, y);
  y += 4.8;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.setTextColor(51, 65, 85);
  pdf.text('VirIntern', marginX, y);
  y += 4.8;
  pdf.setTextColor(10, 102, 194);
  pdf.text('https://virintern.in', marginX, y);
  y += 4.8;
  pdf.setTextColor(11, 31, 58);
  pdf.setFont('helvetica', 'bold');
  pdf.text(`${signatoryTitle.includes('CEO') ? 'CEO & Founder: ' : ''}${signatoryName}`, marginX, y);
  if (signatoryTitle && !signatoryTitle.includes('CEO')) {
    y += 4.5;
    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(71, 85, 105);
    pdf.text(signatoryTitle, marginX, y);
  }
  if (signatoryNote) {
    y += 4.5;
    pdf.setFont('helvetica', 'italic');
    pdf.setFontSize(8.5);
    pdf.setTextColor(100, 116, 139);
    pdf.text(signatoryNote, marginX, y);
  }

  // Right-side QR verification box
  if (qrDataUrl) {
    const qrY = y - 34;
    pdf.setFillColor(248, 250, 252);
    pdf.setDrawColor(203, 213, 225);
    pdf.roundedRect(pageW - marginX - 36, qrY, 36, 42, 2, 2, 'FD');
    pdf.addImage(qrDataUrl, 'PNG', pageW - marginX - 32.5, qrY + 3, 29, 29);
    pdf.setTextColor(11, 31, 58);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.2);
    pdf.text('SCAN TO VERIFY', pageW - marginX - 18, qrY + 36, { align: 'center' });
    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(100, 116, 139);
    pdf.setFontSize(6.5);
    pdf.text(doc.ambassadorId, pageW - marginX - 18, qrY + 39.5, { align: 'center' });
  }

  // Footer band
  pdf.setDrawColor(226, 232, 240);
  pdf.line(marginX, pageH - 22, pageW - marginX, pageH - 22);
  pdf.setTextColor(100, 116, 139);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.5);
  pdf.text(
    'This appointment letter confirms honorary student participation in the VirIntern Student Ambassador Program 2027. Verify online at:',
    pageW / 2,
    pageH - 16.5,
    { align: 'center' }
  );
  pdf.setTextColor(10, 102, 194);
  pdf.text(doc.verificationUrl, pageW / 2, pageH - 12, { align: 'center' });

  pdf.save(`VirIntern-Appointment-Letter-${doc.ambassadorId}.pdf`);
}
