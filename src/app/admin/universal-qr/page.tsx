'use client';

// The one check-in QR for the venue door. The code is drawn here (react-qr-code, an inline SVG) so
// printing and downloading need no outside image service — the old print window asked a third-party
// QR server for a PNG and printed before it had loaded, leaving a blank square.
import { useState, useEffect, useRef } from 'react';
import {
  Container,
  Paper,
  Typography,
  Box,
  Card,
  CardContent,
  Button,
  Alert,
  CircularProgress
} from '@mui/material';
import {
  QrCode,
  Download,
  Print,
  Place,
  Info
} from '@mui/icons-material';
import QRCode from 'react-qr-code';

const LOGO_SRC = '/sathiyanlogo-800.png'; // full logo with the wordmark, for the top of the sheet
const EMBLEM_SRC = '/sathiyan-emblem.png'; // square emblem, sits in the middle of the code

/** Same-origin image as a data URL, so the print page carries it and never waits on the network. */
async function toDataUrl(src: string): Promise<string> {
  try {
    const blob = await (await fetch(src)).blob();
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => resolve('');
      reader.readAsDataURL(blob);
    });
  } catch {
    return '';
  }
}

export default function UniversalQRPage() {
  const [checkInUrl, setCheckInUrl] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>('');
  const [logo, setLogo] = useState<string>('');
  const [emblem, setEmblem] = useState<string>('');
  const qrRef = useRef<HTMLDivElement>(null);

  const generateUniversalQR = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch('/api/attendance/universal-qr');
      const data = await response.json();
      if (data.success && data.data?.qrData) {
        setCheckInUrl(data.data.qrData);
      } else {
        setError('Failed to generate universal QR code');
      }
    } catch (err) {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  /** The QR as SVG markup (what is on screen), for the print page and the PNG download. */
  const qrSvgMarkup = () => {
    const svg = qrRef.current?.querySelector('svg');
    if (!svg) return '';
    const clone = svg.cloneNode(true) as SVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.removeAttribute('style');
    clone.setAttribute('width', '100%');
    clone.setAttribute('height', '100%');
    return clone.outerHTML;
  };

  const loadImage = (src: string) =>
    new Promise<HTMLImageElement | null>((resolve) => {
      if (!src) return resolve(null);
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });

  /** PNG of the code with the emblem in the middle (the QR uses level H, so the badge never breaks a scan). */
  const downloadQRCode = async () => {
    const markup = qrSvgMarkup();
    if (!markup) return;
    const size = 1000;
    const margin = 60;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const qr = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`);
    if (!qr) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(qr, margin, margin, size - margin * 2, size - margin * 2);
    const badge = await loadImage(emblem);
    if (badge) {
      const b = Math.round(size * 0.2);
      const pad = 14;
      const x = (size - b) / 2;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(x - pad, x - pad, b + pad * 2, b + pad * 2, 24);
      ctx.fill();
      ctx.drawImage(badge, x, x, b, b);
    }
    const link = document.createElement('a');
    link.href = canvas.toDataURL('image/png');
    link.download = 'sathiyan_sports_attendance_qr.png';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const printQRCode = () => {
    const markup = qrSvgMarkup();
    if (!markup) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;
    printWindow.document.write(`<!DOCTYPE html>
<html>
  <head>
    <title>Sathiyan Sports – Attendance QR Code</title>
    <style>
      @page { size: A4 portrait; margin: 12mm; }
      html, body { margin: 0; padding: 0; }
      body { font-family: Arial, Helvetica, sans-serif; text-align: center; color: #222; }
      .sheet { border: 3px solid #1976d2; border-radius: 12px; padding: 8mm 8mm 9mm; margin: 0 auto; width: 170mm; box-sizing: border-box; }
      .logo { width: 72mm; height: auto; display: block; margin: 0 auto 2mm; }
      h1 { color: #1976d2; font-size: 30pt; margin: 0 0 2mm; }
      h2 { font-size: 18pt; margin: 0 0 5mm; font-weight: 600; }
      .qr { position: relative; width: 104mm; height: 104mm; margin: 0 auto 5mm; }
      .qr svg { width: 104mm; height: 104mm; display: block; }
      .badge { position: absolute; left: 50%; top: 50%; width: 22mm; height: 22mm; transform: translate(-50%, -50%); background: #fff; border-radius: 3mm; padding: 1.5mm; box-sizing: border-box; }
      .badge img { width: 100%; height: 100%; display: block; }
      .steps { background: #e3f2fd; border-left: 4px solid #1976d2; border-radius: 6px; padding: 4mm 6mm; margin: 0 auto 5mm; width: 130mm; text-align: left; font-size: 13pt; }
      .steps p { margin: 1.5mm 0; }
      .post { font-size: 14pt; font-weight: 700; margin: 0 0 4mm; }
      .foot { font-size: 10pt; color: #777; }
      .foot p { margin: 1mm 0; }
    </style>
  </head>
  <body>
    <div class="sheet">
      ${logo ? `<img class="logo" src="${logo}" alt="Sathiyan Multi-Sport Club" />` : '<h1>Sathiyan Sports</h1>'}
      <h2>Attendance check-in</h2>
      <div class="qr">${markup}${emblem ? `<div class="badge"><img src="${emblem}" alt="" /></div>` : ''}</div>
      <div class="steps">
        <p><strong>How to mark attendance</strong></p>
        <p>1. Scan this code with your phone camera</p>
        <p>2. Enter your mobile number or ChampID</p>
        <p>3. Your attendance is marked</p>
      </div>
      <p class="post">Scan on the way in and on the way out</p>
      <div class="foot">
        <p>${checkInUrl}</p>
        <p>Printed ${new Date().toLocaleDateString('en-GB')}</p>
      </div>
    </div>
  </body>
</html>`);
    printWindow.document.close();
    printWindow.focus();
    // the images are inline data URLs; wait until they are decoded before printing
    const images = Array.from(printWindow.document.images);
    Promise.all(images.map((img) => (img.complete ? Promise.resolve() : new Promise<void>((r) => { img.onload = () => r(); img.onerror = () => r(); }))))
      .then(() => new Promise((r) => setTimeout(r, 200)))
      .then(() => {
        printWindow.print();
        printWindow.close();
      });
  };

  useEffect(() => {
    generateUniversalQR();
    toDataUrl(LOGO_SRC).then(setLogo);
    toDataUrl(EMBLEM_SRC).then(setEmblem);
  }, []);

  return (
    <Container maxWidth="md" sx={{ py: 4 }}>
      <Paper elevation={3} sx={{ p: 4 }}>
        <Box textAlign="center" mb={4}>
          <Typography variant="h4" component="h1" gutterBottom>
            <Place sx={{ mr: 2, verticalAlign: 'middle', fontSize: 40 }} />
            Universal Attendance QR Code
          </Typography>
          <Typography variant="body1" color="text.secondary">
            One QR code to post at the entrance — every member scans the same one
          </Typography>
        </Box>

        {error && (
          <Alert severity="error" sx={{ mb: 3 }} onClose={() => setError('')}>
            {error}
          </Alert>
        )}

        {loading ? (
          <Box textAlign="center" py={4}>
            <CircularProgress size={60} />
            <Typography variant="body1" mt={2}>
              Generating universal QR code...
            </Typography>
          </Box>
        ) : checkInUrl ? (
          <Card>
            <CardContent sx={{ textAlign: 'center', p: 4 }}>
              <Typography variant="h6" gutterBottom sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1 }}>
                <QrCode />
                Universal Attendance QR Code
              </Typography>

              {logo && (
                <Box component="img" src={logo} alt="Sathiyan Multi-Sport Club" sx={{ width: 220, maxWidth: '80%', display: 'block', mx: 'auto', mb: 1 }} />
              )}
              <Box ref={qrRef} sx={{ my: 2, display: 'inline-block', position: 'relative', p: 2, bgcolor: '#fff', border: '2px solid #ddd', borderRadius: 2 }}>
                <QRCode value={checkInUrl} size={280} level="H" />
                {emblem && (
                  <Box sx={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: 66, height: 66, bgcolor: '#fff', borderRadius: 2, p: 0.5, boxSizing: 'border-box' }}>
                    <Box component="img" src={emblem} alt="" sx={{ width: '100%', height: '100%', display: 'block' }} />
                  </Box>
                )}
              </Box>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 2, wordBreak: 'break-all' }}>
                Opens {checkInUrl}
              </Typography>

              <Alert severity="info" sx={{ mb: 3, textAlign: 'left' }}>
                <Typography variant="subtitle2" gutterBottom>
                  <Info sx={{ verticalAlign: 'middle', mr: 1 }} />
                  How it works:
                </Typography>
                <Typography variant="body2">
                  • Post this QR code at your turf entrance<br/>
                  • Anyone can scan it to mark attendance<br/>
                  • Members enter their mobile number or ChampID<br/>
                  • Attendance is tracked automatically with login/logout
                </Typography>
              </Alert>

              <Box display="flex" gap={2} justifyContent="center" flexWrap="wrap">
                <Button
                  variant="contained"
                  startIcon={<Print />}
                  onClick={printQRCode}
                  size="large"
                >
                  Print QR Code
                </Button>

                <Button
                  variant="outlined"
                  startIcon={<Download />}
                  onClick={downloadQRCode}
                  size="large"
                >
                  Download Image
                </Button>

                <Button
                  variant="outlined"
                  onClick={generateUniversalQR}
                  size="large"
                >
                  Regenerate
                </Button>
              </Box>

              <Typography variant="body2" color="text.secondary" mt={3}>
                <strong>Tip:</strong> Print this in A4 size and laminate for weather protection
              </Typography>
            </CardContent>
          </Card>
        ) : (
          <Box textAlign="center">
            <Typography variant="body1" color="text.secondary">
              Unable to generate QR code. Please try again.
            </Typography>
            <Button
              variant="contained"
              onClick={generateUniversalQR}
              sx={{ mt: 2 }}
            >
              Try Again
            </Button>
          </Box>
        )}
      </Paper>
    </Container>
  );
}
