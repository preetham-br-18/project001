import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import type { AmbassadorDocumentRecord, AmbassadorProgramSettings } from '../types';
import { DEFAULT_AMBASSADOR_SETTINGS, formatDocumentDisplayDate } from './ambassadorUtils';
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
  bg.addColorStop(0, '#071426');
  bg.addColorStop(0.5, '#0B1F3A');
  bg.addColorStop(1, '#0F305C');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle electric-blue & cyan radial glow accents
  const glow1 = ctx.createRadialGradient(w * 0.92, h * 0.1, 10, w * 0.92, h * 0.1, 360);
  glow1.addColorStop(0, 'rgba(10, 102, 194, 0.44)');
  glow1.addColorStop(1, 'rgba(10, 102, 194, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, w, h);

  const glow2 = ctx.createRadialGradient(w * 0.08, h * 0.9, 10, w * 0.08, h * 0.9, 300);
  glow2.addColorStop(0, 'rgba(56, 189, 248, 0.18)');
  glow2.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, w, h);

  // Fine architectural security diagonal lines
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
  ctx.lineWidth = 1.5;
  for (let x = -h; x < w + h; x += 44) {
    ctx.beginPath();
    ctx.moveTo(x, h);
    ctx.lineTo(x + h * 0.72, 0);
    ctx.stroke();
  }
  ctx.restore();

  // Subtle gold & cyan concentric rings top-right
  ctx.save();
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.16)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(w - 50, 70, 148, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
  ctx.beginPath();
  ctx.arc(w - 50, 70, 212, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Top gold + electric-blue + cyan executive ribbon
  const ribbon = ctx.createLinearGradient(0, 0, w, 0);
  ribbon.addColorStop(0, '#C9A227');
  ribbon.addColorStop(0.28, '#E5C76B');
  ribbon.addColorStop(0.55, '#0A66C2');
  ribbon.addColorStop(1, '#38BDF8');
  ctx.fillStyle = ribbon;
  ctx.fillRect(0, 0, w, 14);
}

function drawDigitalSeal(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  isRevoked: boolean
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fillStyle = isRevoked ? 'rgba(220, 38, 38, 0.2)' : 'rgba(212, 175, 55, 0.12)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = isRevoked ? '#F87171' : '#E5C76B';
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.beginPath();
  ctx.arc(0, 0, radius - 7, 0, Math.PI * 2);
  ctx.lineWidth = 1;
  ctx.strokeStyle = isRevoked ? 'rgba(248, 113, 113, 0.5)' : 'rgba(229, 199, 107, 0.5)';
  ctx.stroke();

  ctx.fillStyle = isRevoked ? '#FCA5A5' : '#E5C76B';
  ctx.font = '800 9px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('VIRINTERN', 0, -10);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 10px Inter, Arial, sans-serif';
  ctx.fillText(isRevoked ? 'REVOKED' : 'SEAL 2027', 0, 3);
  ctx.fillStyle = isRevoked ? '#FCA5A5' : '#7DD3FC';
  ctx.font = '700 8px Inter, Arial, sans-serif';
  ctx.fillText(isRevoked ? 'INVALID' : 'VERIFIED', 0, 15);
  ctx.restore();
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

  const isRevoked = doc.status === 'revoked';

  // Rounded outer clip
  ctx.save();
  roundRectPath(ctx, 0, 0, CARD_W, CARD_H, 34);
  ctx.clip();

  drawGeometricBackground(ctx, CARD_W, CARD_H);

  // Subtle gold inner executive border frame
  roundRectPath(ctx, 18, 24, CARD_W - 36, CARD_H - 42, 24);
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.34)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Load assets in parallel
  const [logoImg, photoImg, qrDataUrl] = await Promise.all([
    loadImage(VIRINTERN_LOGO_ICON_PATH),
    loadImage(photoUrlOverride || doc.photoUrl || ''),
    QRCode.toDataURL(doc.verificationUrl, {
      errorCorrectionLevel: 'H',
      margin: 1,
      width: 240,
      color: { dark: '#08182E', light: '#FFFFFF' },
    }).catch(() => null),
  ]);
  const qrImg = qrDataUrl ? await loadImage(qrDataUrl) : null;

  // Header brand lockup
  const logoBoxX = 48;
  const logoBoxY = 44;
  const logoBoxSize = 70;
  roundRectPath(ctx, logoBoxX, logoBoxY, logoBoxSize, logoBoxSize, 16);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.98)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.7)';
  ctx.lineWidth = 2;
  ctx.stroke();

  if (logoImg) {
    ctx.drawImage(logoImg, logoBoxX + 9, logoBoxY + 9, logoBoxSize - 18, logoBoxSize - 18);
  } else {
    ctx.fillStyle = '#08182E';
    ctx.font = '800 32px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('VI', logoBoxX + logoBoxSize / 2, logoBoxY + logoBoxSize / 2 + 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '900 35px Inter, Arial, sans-serif';
  ctx.fillText('VIRINTERN', 134, 75);

  ctx.fillStyle = '#E5C76B';
  ctx.font = '800 14.5px Inter, Arial, sans-serif';
  ctx.fillText('STUDENT AMBASSADOR PROGRAM 2027', 134, 102);

  // Top-right Official Digital ID badge
  const badgeW = 240;
  const badgeH = 40;
  const badgeX = CARD_W - 48 - badgeW;
  const badgeY = 58;
  roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 20);
  ctx.fillStyle = 'rgba(201, 162, 39, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(229, 199, 107, 0.6)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#F7E7A9';
  ctx.font = '800 13px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('OFFICIAL DIGITAL ID', badgeX + badgeW / 2, badgeY + 25);
  ctx.textAlign = 'left';

  // Horizontal gold-cyan divider under header
  const divGrad = ctx.createLinearGradient(48, 0, CARD_W - 48, 0);
  divGrad.addColorStop(0, 'rgba(212, 175, 55, 0.8)');
  divGrad.addColorStop(0.5, 'rgba(56, 189, 248, 0.5)');
  divGrad.addColorStop(1, 'rgba(56, 189, 248, 0.08)');
  ctx.fillStyle = divGrad;
  ctx.fillRect(48, 136, CARD_W - 96, 2.5);

  // Left: Profile Photo / Initials Frame with gold + cyan gradient ring
  const photoX = 48;
  const photoY = 170;
  const photoSize = 196;
  ctx.save();
  roundRectPath(ctx, photoX, photoY, photoSize, photoSize, 26);
  const photoRing = ctx.createLinearGradient(photoX, photoY, photoX + photoSize, photoY + photoSize);
  photoRing.addColorStop(0, '#E5C76B');
  photoRing.addColorStop(0.5, '#38BDF8');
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
    initGrad.addColorStop(0, '#10315B');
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
  roundRectPath(ctx, 48, 390, 196, 56, 14);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(229, 199, 107, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#E5C76B';
  ctx.font = '700 11px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('AMBASSADOR ID', 146, 411);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 18px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(doc.ambassadorId, 146, 434);
  ctx.textAlign = 'left';

  // Middle: Identity & Academic Details
  const infoX = 278;
  const infoMaxW = 468;

  ctx.fillStyle = '#7DD3FC';
  ctx.font = '800 14px Inter, Arial, sans-serif';
  ctx.fillText((doc.designation || 'STUDENT AMBASSADOR').toUpperCase(), infoX, 194);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 37px Inter, Arial, sans-serif';
  drawTruncatedText(ctx, doc.name, infoX, 238, infoMaxW);

  // Gold + Cyan accent bar under name
  const nameBar = ctx.createLinearGradient(infoX, 0, infoX + 90, 0);
  nameBar.addColorStop(0, '#E5C76B');
  nameBar.addColorStop(1, '#38BDF8');
  ctx.fillStyle = nameBar;
  ctx.fillRect(infoX, 254, 90, 4);

  const drawField = (label: string, value: string, y: number, w = infoMaxW) => {
    ctx.fillStyle = '#93C5FD';
    ctx.font = '700 11.5px Inter, Arial, sans-serif';
    ctx.fillText(label.toUpperCase(), infoX, y);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '600 19.5px Inter, Arial, sans-serif';
    drawTruncatedText(ctx, value || '—', infoX, y + 25, w);
  };

  drawField('College / Institution', doc.college, 294);
  drawField('Department / Branch', doc.department || doc.university, 360);

  // Bottom Cohort & Validity row
  ctx.fillStyle = '#93C5FD';
  ctx.font = '700 11.5px Inter, Arial, sans-serif';
  ctx.fillText('VALIDITY PERIOD', infoX, 428);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 17.5px Inter, Arial, sans-serif';
  drawTruncatedText(
    ctx,
    `${formatDocumentDisplayDate(doc.validFrom)} – ${formatDocumentDisplayDate(doc.validUntil)}`,
    infoX,
    453,
    330
  );

  // Official Digital Seal inside mid-right lower area
  drawDigitalSeal(ctx, 684, 444, 42, isRevoked);

  // Right: High-contrast QR Code verification panel
  const qrPanelSize = 180;
  const qrPanelX = CARD_W - 48 - qrPanelSize;
  const qrPanelY = 172;
  roundRectPath(ctx, qrPanelX, qrPanelY, qrPanelSize, qrPanelSize, 20);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = 'rgba(229, 199, 107, 0.75)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  if (qrImg) {
    ctx.drawImage(qrImg, qrPanelX + 12, qrPanelY + 12, qrPanelSize - 24, qrPanelSize - 24);
  }
  ctx.fillStyle = '#F7E7A9';
  ctx.font = '800 12px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SCAN TO VERIFY', qrPanelX + qrPanelSize / 2, qrPanelY + qrPanelSize + 24);
  ctx.fillStyle = '#93C5FD';
  ctx.font = '600 11px Inter, Arial, sans-serif';
  ctx.fillText('virintern.in/verify-ambassador', qrPanelX + qrPanelSize / 2, qrPanelY + qrPanelSize + 44);
  ctx.textAlign = 'left';

  // Footer strip
  ctx.fillStyle = 'rgba(4, 13, 27, 0.8)';
  ctx.fillRect(0, CARD_H - 90, CARD_W, 90);
  const footBar = ctx.createLinearGradient(0, 0, CARD_W, 0);
  footBar.addColorStop(0, '#C9A227');
  footBar.addColorStop(0.5, '#0A66C2');
  footBar.addColorStop(1, '#38BDF8');
  ctx.fillStyle = footBar;
  ctx.fillRect(0, CARD_H - 90, CARD_W, 2);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = '600 15px Inter, Arial, sans-serif';
  ctx.fillText(`Serial: ${doc.serialNumber}  ·  Cohort: ${doc.cohortName || '2027'}`, 48, CARD_H - 44);

  ctx.fillStyle = '#E5C76B';
  ctx.font = '700 15.5px Inter, Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('https://virintern.in', CARD_W - 48, CARD_H - 44);
  ctx.textAlign = 'left';

  // Subtle status watermark if revoked
  if (isRevoked) {
    ctx.save();
    ctx.translate(CARD_W / 2, CARD_H / 2);
    ctx.rotate(-0.28);
    ctx.fillStyle = 'rgba(220, 38, 38, 0.22)';
    ctx.fillRect(-380, -48, 760, 96);
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.85)';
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

  const isRevoked = doc.status === 'revoked';

  ctx.save();
  roundRectPath(ctx, 0, 0, CARD_W, CARD_H, 34);
  ctx.clip();

  drawGeometricBackground(ctx, CARD_W, CARD_H);

  // Subtle gold inner border frame
  roundRectPath(ctx, 18, 24, CARD_W - 36, CARD_H - 42, 24);
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.34)';
  ctx.lineWidth = 2;
  ctx.stroke();

  const [logoImg, qrDataUrl] = await Promise.all([
    loadImage(VIRINTERN_LOGO_ICON_PATH),
    QRCode.toDataURL(doc.verificationUrl, {
      errorCorrectionLevel: 'H',
      margin: 1,
      width: 240,
      color: { dark: '#08182E', light: '#FFFFFF' },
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
  ctx.font = '900 30px Inter, Arial, sans-serif';
  ctx.fillText('VIRINTERN', 124, 76);
  ctx.fillStyle = '#E5C76B';
  ctx.font = '800 14.5px Inter, Arial, sans-serif';
  ctx.fillText('STUDENT AMBASSADOR PROGRAM 2027', 124, 100);

  const divGrad = ctx.createLinearGradient(50, 0, CARD_W - 50, 0);
  divGrad.addColorStop(0, 'rgba(212, 175, 55, 0.8)');
  divGrad.addColorStop(1, 'rgba(56, 189, 248, 0.4)');
  ctx.fillStyle = divGrad;
  ctx.fillRect(50, 128, CARD_W - 100, 2);

  // Credential summary grid
  const drawRow = (label: string, value: string, x: number, y: number, w = 290, mono = false) => {
    ctx.fillStyle = '#93C5FD';
    ctx.font = '700 11.5px Inter, Arial, sans-serif';
    ctx.fillText(label.toUpperCase(), x, y);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = mono
      ? '800 21px ui-monospace, SFMono-Regular, Menlo, monospace'
      : '700 19.5px Inter, Arial, sans-serif';
    drawTruncatedText(ctx, value || '—', x, y + 27, w);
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
  drawRow('Program Mode', 'Hybrid · 3 Months', 420, 252, 260);
  drawRow('Document Serial Number', doc.serialNumber, 52, 336, 360, true);
  drawRow('Official Issue Date', formatDocumentDisplayDate(doc.issuedAt), 420, 336, 260);

  // QR block on right
  const qrSize = 186;
  const qrX = CARD_W - 52 - qrSize;
  const qrY = 166;
  roundRectPath(ctx, qrX, qrY, qrSize, qrSize, 20);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = 'rgba(229, 199, 107, 0.75)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  if (qrImg) {
    ctx.drawImage(qrImg, qrX + 12, qrY + 12, qrSize - 24, qrSize - 24);
  }
  ctx.fillStyle = '#F7E7A9';
  ctx.font = '800 12px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('ONLINE VERIFICATION', qrX + qrSize / 2, qrY + qrSize + 24);
  ctx.textAlign = 'left';

  // Verification instructions box
  roundRectPath(ctx, 50, 412, CARD_W - 100, 74, 14);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.28)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#E5C76B';
  ctx.font = '800 12.5px Inter, Arial, sans-serif';
  ctx.fillText('VERIFICATION INSTRUCTIONS', 70, 440);
  ctx.fillStyle = '#E2E8F0';
  ctx.font = '500 14px Inter, Arial, sans-serif';
  ctx.fillText(
    `Scan the QR code or visit https://virintern.in/verify-ambassador/${doc.ambassadorId} to verify active status.`,
    70,
    466
  );

  // Mandatory official disclaimer footer
  ctx.fillStyle = 'rgba(4, 13, 27, 0.84)';
  ctx.fillRect(0, CARD_H - 118, CARD_W, 118);
  const footBar = ctx.createLinearGradient(0, 0, CARD_W, 0);
  footBar.addColorStop(0, '#C9A227');
  footBar.addColorStop(0.5, '#0A66C2');
  footBar.addColorStop(1, '#38BDF8');
  ctx.fillStyle = footBar;
  ctx.fillRect(0, CARD_H - 118, CARD_W, 2);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 13.5px Inter, Arial, sans-serif';
  ctx.fillText(
    'This card is an official digital identification issued solely for participation in the VirIntern',
    52,
    CARD_H - 74
  );
  ctx.fillText(
    'Student Ambassador Program. It is NOT a government-issued identity card or legal employment proof.',
    52,
    CARD_H - 50
  );
  ctx.fillStyle = '#7DD3FC';
  ctx.font = '700 14px Inter, Arial, sans-serif';
  ctx.fillText('VirIntern · Official Campus Leadership Network · https://virintern.in', 52, CARD_H - 22);

  if (isRevoked) {
    ctx.save();
    ctx.translate(CARD_W / 2, CARD_H / 2);
    ctx.rotate(-0.28);
    ctx.fillStyle = 'rgba(220, 38, 38, 0.22)';
    ctx.fillRect(-380, -48, 760, 96);
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.85)';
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
 * Downloads a crisp standalone high-resolution QR Code PNG encoding the exact verification URL.
 */
export async function downloadAmbassadorQrPng(
  ambassadorId: string,
  verificationUrl: string
): Promise<void> {
  const qrDataUrl = await QRCode.toDataURL(verificationUrl, {
    errorCorrectionLevel: 'H',
    margin: 2,
    width: 480,
    color: { dark: '#08182E', light: '#FFFFFF' },
  });
  const qrImg = await loadImage(qrDataUrl);
  if (!qrImg) {
    triggerDownload(qrDataUrl, `VirIntern-QR-${ambassadorId}.png`);
    return;
  }
  const c = document.createElement('canvas');
  c.width = 560;
  c.height = 640;
  const ctx = c.getContext('2d');
  if (!ctx) {
    triggerDownload(qrDataUrl, `VirIntern-QR-${ambassadorId}.png`);
    return;
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, c.width, c.height);

  // Navy top bar + gold stripe
  ctx.fillStyle = '#08182E';
  ctx.fillRect(0, 0, c.width, 64);
  ctx.fillStyle = '#C9A227';
  ctx.fillRect(0, 64, c.width, 4);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 22px Inter, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('VIRINTERN AMBASSADOR VERIFICATION', c.width / 2, 41);

  ctx.drawImage(qrImg, 40, 88, 480, 480);

  ctx.fillStyle = '#08182E';
  ctx.font = '800 22px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(String(ambassadorId).toUpperCase(), c.width / 2, 595);

  ctx.fillStyle = '#0A66C2';
  ctx.font = '600 13px Inter, Arial, sans-serif';
  ctx.fillText(verificationUrl, c.width / 2, 622);

  triggerDownload(c.toDataURL('image/png', 1.0), `VirIntern-QR-${ambassadorId}.png`);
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

  ctx.fillStyle = '#08182E';
  ctx.font = '700 20px Inter, Arial, sans-serif';
  ctx.fillText('FRONT SIDE — CR80 (85.6 × 54 mm)', pad, pad - 14 + 28);
  ctx.drawImage(frontImg, pad, pad + labelH, CARD_W, CARD_H);

  const backTop = pad + labelH + CARD_H + gap;
  ctx.fillStyle = '#08182E';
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

export interface AppointmentLetterPdfSectionMetric {
  id: string;
  page: number;
  topY: number;
  bottomY: number;
  height: number;
}

export interface AppointmentLetterPdfMetrics {
  pageCount: number;
  pageWidthMm: number;
  pageHeightMm: number;
  footerTopY: number;
  contentMaxY: number;
  tier: 'comfortable' | 'balanced' | 'compact';
  overflowedToMultiplePages: boolean;
  sections: AppointmentLetterPdfSectionMetric[];
  allSectionsWithinPrintableArea: boolean;
}

export interface BuildAppointmentLetterPdfOptions {
  logoDataUrl?: string | null;
  qrDataUrl?: string | null;
}

interface LetterDensityPreset {
  name: 'comfortable' | 'balanced' | 'compact';
  headerH: number;
  ribbonH: number;
  topGap: number;
  sectionGap: number;
  headingOverlinePt: number;
  headingPt: number;
  bodyPt: number;
  bodyLineH: number;
  recipientNamePt: number;
  recipientTextPt: number;
  recipientLineH: number;
  subjectPt: number;
  subjectLineH: number;
  subjectPadY: number;
  tableHeaderH: number;
  tableLabelPt: number;
  tableValuePt: number;
  tableLineH: number;
  tablePadY: number;
  cardHeaderPt: number;
  cardBodyPt: number;
  cardLineH: number;
  cardItemGap: number;
  cardPadX: number;
  cardPadY: number;
  conductTitlePt: number;
  conductBodyPt: number;
  conductLineH: number;
  conductPadY: number;
  signTitlePt: number;
  signNamePt: number;
  signSubPt: number;
  sealRadius: number;
  qrImgSize: number;
  qrBoxPadX: number;
  qrBoxPadTop: number;
  qrBoxFooterH: number;
  signMinH: number;
  footerH: number;
  footerGap: number;
}

const LETTER_DENSITY_PRESETS: LetterDensityPreset[] = [
  {
    name: 'comfortable',
    headerH: 30,
    ribbonH: 2,
    topGap: 5.5,
    sectionGap: 3.6,
    headingOverlinePt: 7.2,
    headingPt: 14.5,
    bodyPt: 9.0,
    bodyLineH: 4.1,
    recipientNamePt: 10.8,
    recipientTextPt: 8.4,
    recipientLineH: 3.8,
    subjectPt: 8.6,
    subjectLineH: 3.9,
    subjectPadY: 2.3,
    tableHeaderH: 6.4,
    tableLabelPt: 6.1,
    tableValuePt: 8.0,
    tableLineH: 3.45,
    tablePadY: 1.75,
    cardHeaderPt: 7.7,
    cardBodyPt: 7.6,
    cardLineH: 3.45,
    cardItemGap: 1.3,
    cardPadX: 3.4,
    cardPadY: 3.0,
    conductTitlePt: 7.2,
    conductBodyPt: 7.6,
    conductLineH: 3.55,
    conductPadY: 2.6,
    signTitlePt: 7.8,
    signNamePt: 11.8,
    signSubPt: 8.0,
    sealRadius: 11.2,
    qrImgSize: 25,
    qrBoxPadX: 2.6,
    qrBoxPadTop: 2.4,
    qrBoxFooterH: 8.4,
    signMinH: 38.5,
    footerH: 16.5,
    footerGap: 5.5,
  },
  {
    name: 'balanced',
    headerH: 28,
    ribbonH: 1.8,
    topGap: 4.5,
    sectionGap: 2.9,
    headingOverlinePt: 6.8,
    headingPt: 13.5,
    bodyPt: 8.5,
    bodyLineH: 3.8,
    recipientNamePt: 10.2,
    recipientTextPt: 8.0,
    recipientLineH: 3.55,
    subjectPt: 8.2,
    subjectLineH: 3.65,
    subjectPadY: 2.0,
    tableHeaderH: 6.0,
    tableLabelPt: 5.9,
    tableValuePt: 7.6,
    tableLineH: 3.25,
    tablePadY: 1.5,
    cardHeaderPt: 7.3,
    cardBodyPt: 7.25,
    cardLineH: 3.25,
    cardItemGap: 1.0,
    cardPadX: 3.1,
    cardPadY: 2.6,
    conductTitlePt: 6.9,
    conductBodyPt: 7.25,
    conductLineH: 3.3,
    conductPadY: 2.2,
    signTitlePt: 7.5,
    signNamePt: 11.0,
    signSubPt: 7.6,
    sealRadius: 10.2,
    qrImgSize: 23,
    qrBoxPadX: 2.4,
    qrBoxPadTop: 2.1,
    qrBoxFooterH: 7.8,
    signMinH: 35.0,
    footerH: 16,
    footerGap: 5.0,
  },
  {
    name: 'compact',
    headerH: 26,
    ribbonH: 1.6,
    topGap: 3.8,
    sectionGap: 2.4,
    headingOverlinePt: 6.4,
    headingPt: 12.6,
    bodyPt: 8.0,
    bodyLineH: 3.55,
    recipientNamePt: 9.6,
    recipientTextPt: 7.6,
    recipientLineH: 3.3,
    subjectPt: 7.8,
    subjectLineH: 3.4,
    subjectPadY: 1.7,
    tableHeaderH: 5.6,
    tableLabelPt: 5.6,
    tableValuePt: 7.2,
    tableLineH: 3.05,
    tablePadY: 1.25,
    cardHeaderPt: 6.9,
    cardBodyPt: 6.9,
    cardLineH: 3.05,
    cardItemGap: 0.8,
    cardPadX: 2.8,
    cardPadY: 2.2,
    conductTitlePt: 6.6,
    conductBodyPt: 6.9,
    conductLineH: 3.1,
    conductPadY: 1.9,
    signTitlePt: 7.1,
    signNamePt: 10.2,
    signSubPt: 7.2,
    sealRadius: 9.4,
    qrImgSize: 21.5,
    qrBoxPadX: 2.2,
    qrBoxPadTop: 1.9,
    qrBoxFooterH: 7.4,
    signMinH: 32.5,
    footerH: 15.5,
    footerGap: 4.5,
  },
];

/** Sanitize strings so standard jsPDF Helvetica (WinAnsi) renders cleanly with zero garbled glyphs. */
function pdfSafeText(value: unknown): string {
  return String(value ?? '')
    .replace(/₹/g, 'Rs. ')
    .replace(/\u2018|\u2019/g, "'")
    .replace(/\u201C|\u201D/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ');
}

function drawLetterLogoBadge(
  pdf: jsPDF,
  logoDataUrl: string | null | undefined,
  x: number,
  y: number,
  size: number
) {
  pdf.setFillColor(255, 255, 255);
  pdf.setDrawColor(212, 175, 55);
  pdf.setLineWidth(0.35);
  pdf.roundedRect(x, y, size, size, 2.4, 2.4, 'FD');

  if (logoDataUrl) {
    try {
      const pad = size * 0.1;
      pdf.addImage(logoDataUrl, 'PNG', x + pad, y + pad, size - pad * 2, size - pad * 2);
      return;
    } catch {
      // Fallback to crisp vector monogram below
    }
  }

  pdf.setTextColor(8, 24, 46);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(size * 0.65);
  pdf.text('VI', x + size / 2, y + size * 0.66, { align: 'center' });
}

function drawLetterPageChrome(params: {
  pdf: jsPDF;
  pageW: number;
  pageH: number;
  marginX: number;
  isFirstPage: boolean;
  headerH: number;
  ribbonH: number;
  footerH: number;
  programName: string;
  serialNumber: string;
  issuedDate: string;
  verificationUrl: string;
  logoDataUrl?: string | null;
}) {
  const {
    pdf,
    pageW,
    pageH,
    marginX,
    isFirstPage,
    headerH,
    ribbonH,
    footerH,
    programName,
    serialNumber,
    issuedDate,
    verificationUrl,
    logoDataUrl,
  } = params;

  // White page backdrop
  pdf.setFillColor(255, 255, 255);
  pdf.rect(0, 0, pageW, pageH, 'F');

  // Subtle diagonal geometric watermark across body area
  pdf.saveGraphicsState?.();
  try {
    pdf.setTextColor(240, 244, 249);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(54);
    pdf.text('VIRINTERN', pageW / 2, pageH / 2 + 12, {
      align: 'center',
      angle: 32,
    });
  } catch {
    // Ignore optional rotation failure on older PDF engines
  }
  pdf.restoreGraphicsState?.();

  // Deep Navy Corporate Header Band
  pdf.setFillColor(8, 24, 46); // #08182E
  pdf.rect(0, 0, pageW, headerH, 'F');

  // Decorative electric-blue wedge top-right
  pdf.setFillColor(10, 102, 194);
  pdf.triangle(pageW - (isFirstPage ? 56 : 44), 0, pageW, 0, pageW, headerH, 'F');

  // Gold + electric blue + cyan ribbon under header
  pdf.setFillColor(201, 162, 39);
  pdf.rect(0, headerH, pageW / 3, ribbonH, 'F');
  pdf.setFillColor(10, 102, 194);
  pdf.rect(pageW / 3, headerH, pageW / 3, ribbonH, 'F');
  pdf.setFillColor(56, 189, 248);
  pdf.rect((pageW * 2) / 3, headerH, pageW / 3, ribbonH, 'F');

  if (isFirstPage) {
    const logoSize = Math.min(18, headerH - 9);
    const logoY = (headerH - logoSize) / 2;
    drawLetterLogoBadge(pdf, logoDataUrl, marginX, logoY, logoSize);

    const textX = marginX + logoSize + 4;
    const centerY = headerH / 2;
    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(17.5);
    pdf.text('VIRINTERN', textX, centerY - 1.8);

    pdf.setTextColor(229, 199, 107);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.4);
    const progLines = pdf.splitTextToSize(pdfSafeText(programName).toUpperCase(), 98);
    pdf.text(progLines[0] || '', textX, centerY + 3.4);

    pdf.setTextColor(186, 230, 253);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.9);
    pdf.text('Official Campus Leadership Network · https://virintern.in', textX, centerY + 7.6);

    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.5);
    pdf.text(`REF: ${pdfSafeText(serialNumber)}`, pageW - marginX, centerY - 0.8, {
      align: 'right',
    });
    pdf.setTextColor(226, 232, 240);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.0);
    pdf.text(`Issued: ${pdfSafeText(issuedDate)}`, pageW - marginX, centerY + 4.0, {
      align: 'right',
    });
  } else {
    const centerY = headerH / 2;
    drawLetterLogoBadge(pdf, logoDataUrl, marginX, centerY - 5, 10);
    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11);
    pdf.text('VIRINTERN', marginX + 13, centerY + 1);
    pdf.setTextColor(229, 199, 107);
    pdf.setFontSize(7.0);
    pdf.text('OFFICIAL APPOINTMENT LETTER (CONTINUED)', marginX + 36, centerY + 0.8);
    pdf.setTextColor(226, 232, 240);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6.8);
    pdf.text(`REF: ${pdfSafeText(serialNumber)}`, pageW - marginX, centerY + 0.8, {
      align: 'right',
    });
  }

  // Subtle gold inner security border frame around printable sheet
  pdf.setDrawColor(201, 162, 39);
  pdf.setLineWidth(0.32);
  pdf.rect(5, 5, pageW - 10, pageH - 10);

  // Executive Navy Footer Band
  const footerTopY = pageH - footerH;
  pdf.setFillColor(8, 24, 46);
  pdf.rect(0, footerTopY, pageW, footerH, 'F');
  pdf.setFillColor(201, 162, 39);
  pdf.rect(0, footerTopY, pageW, 1.1, 'F');

  pdf.setTextColor(203, 213, 225);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.6);
  const disclaimerLines = pdf.splitTextToSize(
    pdfSafeText(
      `This official appointment letter confirms honorary student leadership participation in the ${programName}. Not an employment contract or government-issued identity credential.`
    ),
    pageW - marginX * 2
  );
  pdf.text(disclaimerLines.slice(0, 2), pageW / 2, footerTopY + 5.6, { align: 'center' });

  pdf.setTextColor(56, 189, 248);
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(6.9);
  const verifyText = `Verify online: ${pdfSafeText(verificationUrl)}`;
  const verifyLines = pdf.splitTextToSize(verifyText, pageW - marginX * 2 - 20);
  pdf.text(verifyLines[0] || verifyText, pageW / 2, pageH - 4.4, { align: 'center' });
}

interface MeasuredAppointmentLetter {
  preset: LetterDensityPreset;
  revokedLines: string[];
  revokedH: number;
  headingH: number;
  recipientDeptLines: string[];
  recipientNameLines: string[];
  recipientCollegeLines: string[];
  recipientLeftH: number;
  recipientRightH: number;
  recipientH: number;
  subjectLines: string[];
  subjectH: number;
  p1Lines: string[];
  greetingBlockH: number;
  detailsRowsMeasured: Array<{
    left: { label: string; lines: string[]; mono: boolean; isStatus: boolean };
    right: { label: string; lines: string[]; mono: boolean; isStatus: boolean } | null;
    rowH: number;
  }>;
  tableH: number;
  roleItemsMeasured: string[][];
  incentiveItemsMeasured: string[][];
  cardsH: number;
  conductLines: string[];
  conductH: number;
  signLeftH: number;
  signNoteLines: string[];
  qrBoxW: number;
  qrBoxH: number;
  signBlockH: number;
  totalSinglePageH: number;
}

function measureAppointmentLetter(params: {
  pdf: jsPDF;
  preset: LetterDensityPreset;
  contentW: number;
  isRevoked: boolean;
  revokedBannerText: string;
  recipientName: string;
  recipientCollege: string;
  recipientDeptUniv: string;
  subjectText: string;
  openingParagraph: string;
  detailsRows: Array<[string, string, boolean?]>;
  roles: string[];
  incentives: string[];
  conductText: string;
  signatoryNote: string;
  hasQr: boolean;
  ambassadorId: string;
}): MeasuredAppointmentLetter {
  const {
    pdf,
    preset,
    contentW,
    isRevoked,
    revokedBannerText,
    recipientName,
    recipientCollege,
    recipientDeptUniv,
    subjectText,
    openingParagraph,
    detailsRows,
    roles,
    incentives,
    conductText,
    signatoryNote,
    hasQr,
    ambassadorId,
  } = params;

  const headingH = 4.2 + preset.headingPt * 0.42 + 3.2;

  let revokedLines: string[] = [];
  let revokedH = 0;
  if (isRevoked) {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(preset.subjectPt);
    revokedLines = pdf.splitTextToSize(pdfSafeText(revokedBannerText), contentW - 8);
    revokedH = revokedLines.length * preset.subjectLineH + 4.4;
  }

  const recipientLeftW = contentW * 0.62;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(preset.recipientNamePt);
  const recipientNameLines = pdf.splitTextToSize(pdfSafeText(recipientName), recipientLeftW);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(preset.recipientTextPt);
  const recipientCollegeLines = pdf.splitTextToSize(pdfSafeText(recipientCollege), recipientLeftW);
  const recipientDeptLines = recipientDeptUniv
    ? pdf.splitTextToSize(pdfSafeText(recipientDeptUniv), recipientLeftW)
    : [];
  const recipientLeftH =
    3.6 +
    recipientNameLines.length * (preset.recipientNamePt * 0.43) +
    recipientCollegeLines.length * preset.recipientLineH +
    (recipientDeptLines.length > 0 ? recipientDeptLines.length * (preset.recipientLineH - 0.25) + 0.4 : 0);
  const recipientRightH = 3.6 + preset.recipientLineH * 2;
  const recipientH = Math.max(recipientLeftH, recipientRightH);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(preset.subjectPt);
  const subjectLines = pdf.splitTextToSize(pdfSafeText(subjectText), contentW - 9);
  const subjectH = subjectLines.length * preset.subjectLineH + preset.subjectPadY * 2;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(preset.bodyPt);
  const p1Lines = pdf.splitTextToSize(pdfSafeText(openingParagraph), contentW);
  const greetingBlockH = preset.bodyLineH + 1.2 + p1Lines.length * preset.bodyLineH;

  // Details table — 2 columns, zero truncation
  const colW = contentW / 2;
  const cellInnerW = colW - 6.8;
  const detailsRowsMeasured: MeasuredAppointmentLetter['detailsRowsMeasured'] = [];
  let rowsSumH = 0;
  for (let i = 0; i < detailsRows.length; i += 2) {
    const measureCell = (entry?: [string, string, boolean?]) => {
      if (!entry) return null;
      const [label, val, mono = false] = entry;
      pdf.setFont(mono ? 'courier' : 'helvetica', 'bold');
      pdf.setFontSize(preset.tableValuePt);
      const lines = pdf.splitTextToSize(pdfSafeText(val || '—'), cellInnerW);
      return {
        label,
        lines,
        mono,
        isStatus: label === 'Appointment Status',
      };
    };
    const left = measureCell(detailsRows[i])!;
    const right = measureCell(detailsRows[i + 1]);
    const maxLines = Math.max(left.lines.length, right ? right.lines.length : 1);
    const labelBlockH = 3.1;
    const rowH = labelBlockH + maxLines * preset.tableLineH + preset.tablePadY * 2;
    rowsSumH += rowH;
    detailsRowsMeasured.push({ left, right, rowH });
  }
  const tableH = preset.tableHeaderH + rowsSumH;

  // Side-by-side cards (Roles & Recognition/Incentives)
  const cardGap = 4.6;
  const cardW = (contentW - cardGap) / 2;
  const cardTextW = cardW - preset.cardPadX * 2 - 2.6;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(preset.cardBodyPt);
  const roleItemsMeasured = roles.map((item) => pdf.splitTextToSize(pdfSafeText(item), cardTextW));
  const incentiveItemsMeasured = incentives.map((item) =>
    pdf.splitTextToSize(pdfSafeText(item), cardTextW)
  );
  const calcCardH = (items: string[][]) => {
    const headerBlock = preset.cardPadY + 5.6;
    const listH = items.reduce(
      (sum, lines, idx) =>
        sum + lines.length * preset.cardLineH + (idx < items.length - 1 ? preset.cardItemGap : 0),
      0
    );
    return headerBlock + listH + preset.cardPadY + 0.6;
  };
  const cardsH = Math.max(calcCardH(roleItemsMeasured), calcCardH(incentiveItemsMeasured));

  // Expectations & Code of Conduct
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(preset.conductBodyPt);
  const conductLines = pdf.splitTextToSize(pdfSafeText(conductText), contentW - 7.5);
  const conductH = preset.conductPadY + 4.3 + conductLines.length * preset.conductLineH + preset.conductPadY;

  // Authorized Signatory + Official Seal + QR Verification Block
  const signNoteLines = signatoryNote
    ? (() => {
        pdf.setFont('helvetica', 'italic');
        pdf.setFontSize(Math.max(6.4, preset.signSubPt - 0.8));
        return pdf.splitTextToSize(pdfSafeText(signatoryNote), 68);
      })()
    : [];
  const signLeftH =
    3.6 + // top divider gap
    3.8 + // "Issued with authority by,"
    6.4 + // space above CEO name
    4.6 + // name + gold bar
    3.9 + // title
    3.7 + // VirIntern · URL
    (signNoteLines.length > 0 ? signNoteLines.length * 3.1 + 1.0 : 0) +
    1.5;

  const qrBoxW = hasQr ? Math.max(preset.qrImgSize + preset.qrBoxPadX * 2, ambassadorId.length * 1.6 + 8) : 0;
  const qrBoxH = hasQr ? preset.qrBoxPadTop + preset.qrImgSize + preset.qrBoxFooterH : 0;
  const sealTotalH = preset.sealRadius * 2 + 6;
  const signBlockH = Math.max(preset.signMinH, signLeftH, qrBoxH + 3.5, sealTotalH);

  const blocks: number[] = [
    headingH,
    ...(isRevoked ? [revokedH] : []),
    recipientH,
    subjectH,
    greetingBlockH,
    tableH,
    cardsH,
    conductH,
    signBlockH,
  ];
  const totalSinglePageH =
    blocks.reduce((a, b) => a + b, 0) + preset.sectionGap * (blocks.length - 1);

  return {
    preset,
    revokedLines,
    revokedH,
    headingH,
    recipientDeptLines,
    recipientNameLines,
    recipientCollegeLines,
    recipientLeftH,
    recipientRightH,
    recipientH,
    subjectLines,
    subjectH,
    p1Lines,
    greetingBlockH,
    detailsRowsMeasured,
    tableH,
    roleItemsMeasured,
    incentiveItemsMeasured,
    cardsH,
    conductLines,
    conductH,
    signLeftH,
    signNoteLines,
    qrBoxW,
    qrBoxH,
    signBlockH,
    totalSinglePageH,
  };
}

/**
 * Pure A4 Portrait (210 × 297 mm) Appointment Letter PDF builder with intelligent
 * 3-tier content fitting and automatic Page 2 continuation when content genuinely overflows.
 * Returns both the jsPDF instance and exact layout metrics for automated verification.
 */
export async function buildAppointmentLetterPdfWithMetrics(
  doc: AmbassadorDocumentRecord,
  settings?: Partial<AmbassadorProgramSettings>,
  options?: BuildAppointmentLetterPdfOptions
): Promise<{ pdf: jsPDF; metrics: AppointmentLetterPdfMetrics }> {
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageW = 210;
  const pageH = 297;
  const marginX = 14;
  const contentW = pageW - marginX * 2;
  const isRevoked = doc.status === 'revoked';

  const programName =
    settings?.programName ||
    DEFAULT_AMBASSADOR_SETTINGS.programName ||
    'VirIntern Student Ambassador Program 2027';
  const durationMonths = Number(
    settings?.durationMonths ?? DEFAULT_AMBASSADOR_SETTINGS.durationMonths ?? 3
  );
  const programDuration = `${durationMonths} Month${durationMonths === 1 ? '' : 's'}`;
  const programMode = settings?.programModel || DEFAULT_AMBASSADOR_SETTINGS.programModel || 'Hybrid';
  const commissionPercent = Number(
    settings?.commissionPercent ?? DEFAULT_AMBASSADOR_SETTINGS.commissionPercent ?? 10
  );
  const minWithdrawalInr = Number(
    settings?.minWithdrawalInr ?? DEFAULT_AMBASSADOR_SETTINGS.minWithdrawalInr ?? 500
  );
  const signatoryName =
    doc.signatoryName || settings?.authorizedSignatoryName || 'Preetham B R';
  const signatoryTitle =
    doc.signatoryTitle || settings?.authorizedSignatoryTitle || 'CEO of VirIntern';
  const signatoryNote = doc.signatoryNote ?? settings?.authorizedSignatoryNote ?? '';
  const issuedDateStr = formatDocumentDisplayDate(doc.issuedAt);
  const verificationUrl =
    doc.verificationUrl || `https://virintern.in/verify-ambassador/${doc.ambassadorId}`;

  // Prepare crisp high-res QR code (works in both browser and Node.js!)
  const qrDataUrl =
    options?.qrDataUrl !== undefined
      ? options.qrDataUrl
      : await QRCode.toDataURL(verificationUrl, {
          errorCorrectionLevel: 'H',
          margin: 2,
          width: 480,
          color: { dark: '#08182E', light: '#FFFFFF' },
        }).catch(() => null);

  // Prepare logo PNG data URL in browser environments (falls back cleanly to vector VI badge)
  let logoDataUrl = options?.logoDataUrl ?? null;
  if (options?.logoDataUrl === undefined && typeof document !== 'undefined') {
    const logoImg = await loadImage(VIRINTERN_LOGO_ICON_PATH);
    if (logoImg) {
      try {
        const c = document.createElement('canvas');
        c.width = 256;
        c.height = 256;
        const cx = c.getContext('2d');
        if (cx) {
          cx.fillStyle = '#FFFFFF';
          cx.fillRect(0, 0, 256, 256);
          cx.drawImage(logoImg, 12, 12, 232, 232);
          logoDataUrl = c.toDataURL('image/png', 1.0);
        }
      } catch {
        logoDataUrl = null;
      }
    }
  }

  const appointmentStatusLabel = isRevoked
    ? 'Revoked'
    : doc.status === 'superseded'
    ? 'Superseded'
    : 'Approved & Active';

  const revokedBannerText = `REVOKED DOCUMENT${doc.revokedReason ? ` — Reason: ${doc.revokedReason}` : ' — This appointment has been revoked by VirIntern.'}`;
  const deptUniv = [doc.department, doc.university].filter(Boolean).join(' · ');
  const subjectText = `Subject: Appointment as ${doc.designation || 'Student Ambassador'} — ${programName}`;
  const openingParagraph = `We are honored to confirm your official selection and appointment as a ${
    doc.designation || 'Student Ambassador'
  } under the ${programName}. Following the successful review and administrator approval of your application, you are authorized to represent VirIntern across your campus community during the designated ${programDuration.toLowerCase()} leadership cohort.`;

  const detailsRows: Array<[string, string, boolean?]> = [
    ['Appointment Ref. No.', doc.serialNumber, true],
    ['Full Name', doc.name, false],
    ['Ambassador ID', doc.ambassadorId, true],
    ['Official Designation', doc.designation || 'Student Ambassador', false],
    ['College / Institution', doc.college, false],
    ['Department / Branch', doc.department || doc.university || '—', false],
    ['Program Commencement', formatDocumentDisplayDate(doc.validFrom), false],
    ['Program Completion', formatDocumentDisplayDate(doc.validUntil), false],
    ['Program Duration', programDuration, false],
    ['Program Mode', programMode, false],
    ['Appointment Status', appointmentStatusLabel, false],
    ['Assigned Referral Code', doc.referralCode, true],
  ];

  const roles = [
    'Represent VirIntern professionally across campus clubs and peer networks.',
    'Promote verified virtual internships and practical project learning opportunities.',
    'Share accurate program updates using your assigned Ambassador Referral Code.',
    'Submit authentic campus outreach activities and feedback via the portal.',
  ];

  const incentives = [
    `${commissionPercent}% commission on eligible verified paid orders attributed to your referral code.`,
    `Wallet payout eligibility starting from Rs. ${minWithdrawalInr} minimum balance.`,
    'Official verified certificates for Appointment, Excellence & Completion.',
    'Leaderboard recognition, Lead Ambassador eligibility & approved competitions.',
  ];

  const conductText =
    'Ambassadors must uphold integrity, transparency, and respect for student communities at all times. Misrepresentation, spam, fabricated activity claims, or self-referrals violate program guidelines and may result in immediate revocation of this appointment and associated credentials.';

  const measureParams = {
    pdf,
    contentW,
    isRevoked,
    revokedBannerText,
    recipientName: doc.name,
    recipientCollege: doc.college,
    recipientDeptUniv: deptUniv,
    subjectText,
    openingParagraph,
    detailsRows,
    roles,
    incentives,
    conductText,
    signatoryNote,
    hasQr: Boolean(qrDataUrl),
    ambassadorId: doc.ambassadorId,
  };

  // Pass 1: Choose the most comfortable readable tier that fits 100% cleanly on ONE A4 page.
  let chosen: MeasuredAppointmentLetter | null = null;
  for (const preset of LETTER_DENSITY_PRESETS) {
    const startY = preset.headerH + preset.ribbonH + preset.topGap;
    const maxY = pageH - preset.footerH - preset.footerGap;
    const availH = maxY - startY;
    const measured = measureAppointmentLetter({ ...measureParams, preset });
    if (measured.totalSinglePageH <= availH) {
      chosen = measured;
      break;
    }
  }

  // Fallback: If content genuinely exceeds even the compact readable single-page budget,
  // render with the balanced preset and flow cleanly onto Page 2+ (NEVER truncate or clip!).
  const overflowedToMultiplePages = !chosen;
  if (!chosen) {
    chosen = measureAppointmentLetter({ ...measureParams, preset: LETTER_DENSITY_PRESETS[1] });
  }

  const p = chosen.preset;
  const footerTopY = pageH - p.footerH;
  const contentMaxY = footerTopY - p.footerGap;
  const continuationHeaderH = 18;
  const continuationRibbonH = 1.6;

  let currentPage = 1;
  let y = p.headerH + p.ribbonH + p.topGap;
  const sections: AppointmentLetterPdfSectionMetric[] = [];

  const renderChrome = (isFirst: boolean) => {
    drawLetterPageChrome({
      pdf,
      pageW,
      pageH,
      marginX,
      isFirstPage: isFirst,
      headerH: isFirst ? p.headerH : continuationHeaderH,
      ribbonH: isFirst ? p.ribbonH : continuationRibbonH,
      footerH: p.footerH,
      programName,
      serialNumber: doc.serialNumber,
      issuedDate: issuedDateStr,
      verificationUrl,
      logoDataUrl,
    });
  };

  renderChrome(true);

  const ensureSpace = (neededH: number) => {
    if (y + neededH > contentMaxY) {
      pdf.addPage('a4', 'portrait');
      currentPage += 1;
      renderChrome(false);
      y = continuationHeaderH + continuationRibbonH + 6.5;
    }
  };

  const recordSection = (id: string, topY: number, height: number) => {
    sections.push({
      id,
      page: currentPage,
      topY: Number(topY.toFixed(2)),
      bottomY: Number((topY + height).toFixed(2)),
      height: Number(height.toFixed(2)),
    });
  };

  // 1. Official Heading Banner
  ensureSpace(chosen.headingH);
  const headingTop = y;
  pdf.setTextColor(179, 139, 29);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(p.headingOverlinePt);
  pdf.text('EXECUTIVE CREDENTIAL DOCUMENT', pageW / 2, y + 2.4, { align: 'center' });
  pdf.setTextColor(8, 24, 46);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(p.headingPt);
  pdf.text('OFFICIAL APPOINTMENT LETTER', pageW / 2, y + 2.4 + p.headingPt * 0.42, {
    align: 'center',
  });
  pdf.setDrawColor(201, 162, 39);
  pdf.setLineWidth(0.45);
  const ruleY = headingTop + chosen.headingH - 0.6;
  pdf.line(marginX + 28, ruleY, pageW - marginX - 28, ruleY);
  recordSection('heading', headingTop, chosen.headingH);
  y = headingTop + chosen.headingH + p.sectionGap;

  // 2. Optional Revoked Banner
  if (isRevoked) {
    ensureSpace(chosen.revokedH);
    const top = y;
    pdf.setFillColor(254, 242, 242);
    pdf.setDrawColor(220, 38, 38);
    pdf.setLineWidth(0.35);
    pdf.roundedRect(marginX, top, contentW, chosen.revokedH, 1.5, 1.5, 'FD');
    pdf.setTextColor(185, 28, 28);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(p.subjectPt);
    pdf.text(chosen.revokedLines, pageW / 2, top + 4.4, { align: 'center' });
    recordSection('revoked_banner', top, chosen.revokedH);
    y = top + chosen.revokedH + p.sectionGap;
  }

  // 3. Recipient & Date Block
  ensureSpace(chosen.recipientH);
  const recTop = y;
  pdf.setTextColor(100, 116, 139);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.2);
  pdf.text('TO,', marginX, recTop + 2.6);
  pdf.text(`DATE OF ISSUE: ${pdfSafeText(issuedDateStr).toUpperCase()}`, pageW - marginX, recTop + 2.6, {
    align: 'right',
  });

  let leftY = recTop + 3.6 + p.recipientNamePt * 0.34;
  pdf.setTextColor(8, 24, 46);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(p.recipientNamePt);
  pdf.text(chosen.recipientNameLines, marginX, leftY);
  leftY += (chosen.recipientNameLines.length - 1) * (p.recipientNamePt * 0.43) + p.recipientLineH + 0.5;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(p.recipientTextPt);
  pdf.setTextColor(51, 65, 85);
  pdf.text(chosen.recipientCollegeLines, marginX, leftY);
  leftY += chosen.recipientCollegeLines.length * p.recipientLineH;
  if (chosen.recipientDeptLines.length > 0) {
    pdf.setFontSize(Math.max(6.8, p.recipientTextPt - 0.6));
    pdf.setTextColor(100, 116, 139);
    pdf.text(chosen.recipientDeptLines, marginX, leftY + 0.2);
  }

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(p.recipientTextPt - 0.2);
  pdf.setTextColor(71, 85, 105);
  pdf.text(
    `Cohort: ${pdfSafeText(doc.cohortName || 'January–March 2027')}`,
    pageW - marginX,
    recTop + 3.6 + p.recipientLineH,
    { align: 'right' }
  );
  recordSection('recipient', recTop, chosen.recipientH);
  y = recTop + chosen.recipientH + p.sectionGap;

  // 4. Subject Bar
  ensureSpace(chosen.subjectH);
  const subjTop = y;
  pdf.setFillColor(240, 247, 255);
  pdf.setDrawColor(191, 219, 254);
  pdf.setLineWidth(0.25);
  pdf.roundedRect(marginX, subjTop, contentW, chosen.subjectH, 1.4, 1.4, 'FD');
  pdf.setFillColor(10, 102, 194);
  pdf.rect(marginX, subjTop, 2.1, chosen.subjectH, 'F');
  pdf.setTextColor(8, 24, 46);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(p.subjectPt);
  pdf.text(chosen.subjectLines, marginX + 4.8, subjTop + p.subjectPadY + p.subjectPt * 0.34);
  recordSection('subject', subjTop, chosen.subjectH);
  y = subjTop + chosen.subjectH + p.sectionGap;

  // 5. Greeting & Opening Paragraph
  ensureSpace(chosen.greetingBlockH);
  const greetTop = y;
  pdf.setTextColor(8, 24, 46);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(p.bodyPt);
  pdf.text(pdfSafeText(`Dear ${doc.name},`), marginX, greetTop + p.bodyPt * 0.34);
  pdf.setTextColor(30, 41, 59);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(p.bodyPt);
  pdf.text(chosen.p1Lines, marginX, greetTop + p.bodyLineH + 1.2 + p.bodyPt * 0.34);
  recordSection('opening_paragraph', greetTop, chosen.greetingBlockH);
  y = greetTop + chosen.greetingBlockH + p.sectionGap;

  // 6. Appointment & Program Details Table (zero truncation, auto row heights)
  const colW = contentW / 2;
  const drawTableHeader = (top: number) => {
    pdf.setFillColor(11, 31, 58);
    pdf.rect(marginX, top, contentW, p.tableHeaderH, 'F');
    pdf.setTextColor(229, 199, 107);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.1);
    pdf.text('APPOINTMENT & PROGRAM DETAILS', marginX + 3.4, top + p.tableHeaderH * 0.68);
    pdf.setTextColor(186, 230, 253);
    pdf.setFontSize(6.6);
    pdf.text(`VERIFIED RECORD · v${doc.version}`, pageW - marginX - 3.4, top + p.tableHeaderH * 0.68, {
      align: 'right',
    });
  };

  ensureSpace(p.tableHeaderH + (chosen.detailsRowsMeasured[0]?.rowH || 8));
  const tableStartY = y;
  drawTableHeader(y);
  y += p.tableHeaderH;

  chosen.detailsRowsMeasured.forEach((rowObj, rIdx) => {
    if (y + rowObj.rowH > contentMaxY) {
      pdf.addPage('a4', 'portrait');
      currentPage += 1;
      renderChrome(false);
      y = continuationHeaderH + continuationRibbonH + 6.5;
      drawTableHeader(y);
      y += p.tableHeaderH;
    }

    const rowTop = y;
    pdf.setFillColor(rIdx % 2 === 0 ? 248 : 255, rIdx % 2 === 0 ? 250 : 255, rIdx % 2 === 0 ? 252 : 255);
    pdf.setDrawColor(203, 213, 225);
    pdf.setLineWidth(0.22);
    pdf.rect(marginX, rowTop, contentW, rowObj.rowH, 'FD');
    pdf.line(marginX + colW, rowTop, marginX + colW, rowTop + rowObj.rowH);

    const drawCell = (
      cell: NonNullable<MeasuredAppointmentLetter['detailsRowsMeasured'][number]['left']> | null,
      xBase: number
    ) => {
      if (!cell) return;
      pdf.setTextColor(100, 116, 139);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(p.tableLabelPt);
      pdf.text(pdfSafeText(cell.label).toUpperCase(), xBase + 3.4, rowTop + p.tablePadY + 2.0);

      if (cell.isStatus) {
        pdf.setTextColor(isRevoked ? 185 : 4, isRevoked ? 28 : 120, isRevoked ? 28 : 87);
        pdf.setFont('helvetica', 'bold');
      } else if (cell.mono) {
        pdf.setTextColor(10, 102, 194);
        pdf.setFont('courier', 'bold');
      } else {
        pdf.setTextColor(8, 24, 46);
        pdf.setFont('helvetica', 'bold');
      }
      pdf.setFontSize(p.tableValuePt);
      pdf.text(cell.lines, xBase + 3.4, rowTop + p.tablePadY + 3.1 + p.tableValuePt * 0.34);
    };

    drawCell(rowObj.left, marginX);
    drawCell(rowObj.right, marginX + colW);
    y += rowObj.rowH;
  });
  recordSection('appointment_details', tableStartY, y - tableStartY);
  y += p.sectionGap;

  // 7. Two Side-by-Side Cards: Roles & Responsibilities + Recognition & Incentives
  ensureSpace(chosen.cardsH);
  const cardsTop = y;
  const cardGap = 4.6;
  const cardW = (contentW - cardGap) / 2;

  const drawBulletCard = (paramsCard: {
    x: number;
    title: string;
    items: string[][];
    fillRgb: [number, number, number];
    borderRgb: [number, number, number];
    bulletRgb: [number, number, number];
  }) => {
    const { x, title, items, fillRgb, borderRgb, bulletRgb } = paramsCard;
    pdf.setFillColor(...fillRgb);
    pdf.setDrawColor(...borderRgb);
    pdf.setLineWidth(0.28);
    pdf.roundedRect(x, cardsTop, cardW, chosen!.cardsH, 1.6, 1.6, 'FD');

    pdf.setTextColor(11, 31, 58);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(p.cardHeaderPt);
    pdf.text(title, x + p.cardPadX, cardsTop + p.cardPadY + 2.6);

    pdf.setDrawColor(201, 162, 39);
    pdf.setLineWidth(0.32);
    pdf.line(
      x + p.cardPadX,
      cardsTop + p.cardPadY + 4.1,
      x + cardW - p.cardPadX,
      cardsTop + p.cardPadY + 4.1
    );

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(p.cardBodyPt);
    let cy = cardsTop + p.cardPadY + 5.6 + p.cardBodyPt * 0.34;
    items.forEach((lines, idx) => {
      // Crisp vector bullet dot
      pdf.setFillColor(...bulletRgb);
      pdf.circle(x + p.cardPadX + 0.9, cy - 0.8, 0.55, 'F');
      pdf.setTextColor(51, 65, 85);
      pdf.text(lines, x + p.cardPadX + 2.6, cy);
      cy += lines.length * p.cardLineH + (idx < items.length - 1 ? p.cardItemGap : 0);
    });
  };

  drawBulletCard({
    x: marginX,
    title: 'ROLES & RESPONSIBILITIES',
    items: chosen.roleItemsMeasured,
    fillRgb: [255, 255, 255],
    borderRgb: [203, 213, 225],
    bulletRgb: [10, 102, 194],
  });

  drawBulletCard({
    x: marginX + cardW + cardGap,
    title: 'RECOGNITION & INCENTIVES',
    items: chosen.incentiveItemsMeasured,
    fillRgb: [255, 253, 246],
    borderRgb: [229, 199, 107],
    bulletRgb: [179, 139, 29],
  });

  recordSection('roles_and_incentives', cardsTop, chosen.cardsH);
  y = cardsTop + chosen.cardsH + p.sectionGap;

  // 8. Expectations & Code of Conduct Box
  ensureSpace(chosen.conductH);
  const conductTop = y;
  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.25);
  pdf.roundedRect(marginX, conductTop, contentW, chosen.conductH, 1.5, 1.5, 'FD');
  pdf.setFillColor(11, 31, 58);
  pdf.rect(marginX, conductTop, 1.8, chosen.conductH, 'F');
  pdf.setTextColor(8, 24, 46);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(p.conductTitlePt);
  pdf.text('EXPECTATIONS & CODE OF CONDUCT', marginX + 4.0, conductTop + p.conductPadY + 2.3);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(p.conductBodyPt);
  pdf.setTextColor(51, 65, 85);
  pdf.text(
    chosen.conductLines,
    marginX + 4.0,
    conductTop + p.conductPadY + 4.3 + p.conductBodyPt * 0.34
  );
  recordSection('code_of_conduct', conductTop, chosen.conductH);
  y = conductTop + chosen.conductH + p.sectionGap;

  // 9. Authorized Signatory, Official Digital Seal & Scannable QR Verification Block
  // Anchored cleanly from blockTopY so NOTHING ever shifts negative or clips the footer!
  ensureSpace(chosen.signBlockH);
  const signBlockTop = y;
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.28);
  pdf.line(marginX, signBlockTop, pageW - marginX, signBlockTop);

  // If there is generous leftover room on the final page, anchor nicely inside remaining area
  const sigTop = signBlockTop + 3.6;

  // Left: Authorized Signatory
  let sy = sigTop + 2.8;
  pdf.setTextColor(100, 116, 139);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(p.signTitlePt);
  pdf.text('Issued with authority by,', marginX, sy);
  sy += 6.4;

  pdf.setTextColor(8, 24, 46);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(p.signNamePt);
  pdf.text(pdfSafeText(signatoryName), marginX, sy);
  sy += 2.0;

  pdf.setDrawColor(201, 162, 39);
  pdf.setLineWidth(0.65);
  pdf.line(marginX, sy, marginX + 52, sy);
  sy += 3.9;

  pdf.setTextColor(10, 102, 194);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(p.signSubPt);
  pdf.text(pdfSafeText(signatoryTitle || 'CEO of VirIntern'), marginX, sy);
  sy += 3.7;

  pdf.setTextColor(71, 85, 105);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(Math.max(6.8, p.signSubPt - 0.5));
  pdf.text('VirIntern  ·  https://virintern.in', marginX, sy);

  if (chosen.signNoteLines.length > 0) {
    sy += 3.6;
    pdf.setFont('helvetica', 'italic');
    pdf.setFontSize(Math.max(6.4, p.signSubPt - 0.8));
    pdf.setTextColor(100, 116, 139);
    pdf.text(chosen.signNoteLines, marginX, sy);
  }

  // Center: Official Digital Corporate Seal Badge
  const sealR = p.sealRadius;
  const sealX = marginX + contentW * 0.58;
  const sealY = signBlockTop + Math.max(chosen.signBlockH / 2 + 1.0, sealR + 3.5);
  pdf.setFillColor(isRevoked ? 254 : 250, isRevoked ? 242 : 247, isRevoked ? 242 : 235);
  pdf.setDrawColor(isRevoked ? 220 : 201, isRevoked ? 38 : 162, isRevoked ? 38 : 39);
  pdf.setLineWidth(0.55);
  try {
    pdf.setLineDashPattern?.([1.4, 0.9], 0);
  } catch {
    // Optional dash support
  }
  pdf.circle(sealX, sealY, sealR, 'FD');
  try {
    pdf.setLineDashPattern?.([], 0);
  } catch {
    // Reset dash pattern
  }
  pdf.setLineWidth(0.22);
  pdf.circle(sealX, sealY, sealR - 1.6, 'S');
  pdf.setTextColor(isRevoked ? 185 : 8, isRevoked ? 28 : 24, isRevoked ? 28 : 46);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(Math.max(4.7, sealR * 0.43));
  pdf.text('VIRINTERN OFFICIAL', sealX, sealY - sealR * 0.25, { align: 'center' });
  pdf.setTextColor(isRevoked ? 185 : 179, isRevoked ? 28 : 139, isRevoked ? 28 : 29);
  pdf.setFontSize(Math.max(5.5, sealR * 0.53));
  pdf.text(isRevoked ? 'REVOKED' : 'DIGITAL SEAL', sealX, sealY + sealR * 0.14, { align: 'center' });
  pdf.setTextColor(71, 85, 105);
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(Math.max(4.3, sealR * 0.39));
  pdf.text(pdfSafeText(doc.ambassadorId), sealX, sealY + sealR * 0.46, { align: 'center' });

  // Right: High-Resolution Scannable QR Verification Card
  if (qrDataUrl) {
    const qrBoxW = chosen.qrBoxW;
    const qrBoxH = chosen.qrBoxH;
    const qrBoxX = pageW - marginX - qrBoxW;
    const qrBoxY = signBlockTop + Math.max(3.0, (chosen.signBlockH - qrBoxH) / 2);
    pdf.setFillColor(255, 255, 255);
    pdf.setDrawColor(11, 31, 58);
    pdf.setLineWidth(0.35);
    pdf.roundedRect(qrBoxX, qrBoxY, qrBoxW, qrBoxH, 1.8, 1.8, 'FD');

    const imgX = qrBoxX + (qrBoxW - p.qrImgSize) / 2;
    const imgY = qrBoxY + p.qrBoxPadTop;
    pdf.addImage(qrDataUrl, 'PNG', imgX, imgY, p.qrImgSize, p.qrImgSize);

    pdf.setTextColor(8, 24, 46);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.2);
    pdf.text('SCAN TO VERIFY', qrBoxX + qrBoxW / 2, imgY + p.qrImgSize + 3.0, { align: 'center' });
    pdf.setTextColor(10, 102, 194);
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(5.9);
    pdf.text(pdfSafeText(doc.ambassadorId), qrBoxX + qrBoxW / 2, imgY + p.qrImgSize + 6.1, {
      align: 'center',
    });
  }

  recordSection('signature_seal_qr', signBlockTop, chosen.signBlockH);
  y = signBlockTop + chosen.signBlockH;

  // Stamp page numbers cleanly inside footer if multi-page
  const totalPages = pdf.getNumberOfPages();
  if (totalPages > 1) {
    for (let pg = 1; pg <= totalPages; pg++) {
      pdf.setPage(pg);
      pdf.setTextColor(148, 163, 184);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(6.2);
      pdf.text(`Page ${pg} of ${totalPages}`, pageW - marginX, pageH - 4.4, { align: 'right' });
    }
  }

  const allSectionsWithinPrintableArea = sections.every(
    (sec) => sec.topY >= 0 && sec.bottomY <= contentMaxY + 0.05
  );

  return {
    pdf,
    metrics: {
      pageCount: totalPages,
      pageWidthMm: pageW,
      pageHeightMm: pageH,
      footerTopY,
      contentMaxY,
      tier: p.name,
      overflowedToMultiplePages,
      sections,
      allSectionsWithinPrintableArea,
    },
  };
}

export async function buildAppointmentLetterPdf(
  doc: AmbassadorDocumentRecord,
  settings?: Partial<AmbassadorProgramSettings>,
  options?: BuildAppointmentLetterPdfOptions
): Promise<jsPDF> {
  const { pdf } = await buildAppointmentLetterPdfWithMetrics(doc, settings, options);
  return pdf;
}

function savePdfReliably(pdf: jsPDF, filename: string) {
  try {
    const blob = pdf.output('blob');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore cleanup failure
      }
    }, 15000);
  } catch {
    pdf.save(filename);
  }
}

/**
 * Downloads an Executive Corporate A4 Portrait Appointment / Joining Letter PDF (210 × 297 mm).
 * Auto-fits all sections cleanly within the printable area with zero vertical clipping,
 * and seamlessly flows to a properly formatted Page 2 if content genuinely exceeds one page.
 */
export async function downloadAppointmentLetterPdf(
  doc: AmbassadorDocumentRecord,
  settings?: Partial<AmbassadorProgramSettings>
): Promise<void> {
  const pdf = await buildAppointmentLetterPdf(doc, settings);
  const safeId = String(doc.ambassadorId || 'Ambassador').replace(/[^a-zA-Z0-9_-]/g, '-');
  savePdfReliably(pdf, `VirIntern-Appointment-Letter-${safeId}.pdf`);
}
