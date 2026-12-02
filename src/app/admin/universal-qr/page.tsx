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

export default function UniversalQRPage() {
  const [checkInUrl, setCheckInUrl] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>('');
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

  const downloadQRCode = () => {
    const markup = qrSvgMarkup();
    if (!markup) return;
    const size = 1000;
    const margin = 60;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = new Image();
    img.onload = () => {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, margin, margin, size - margin * 2, size - margin * 2);
      const link = document.createElement('a');
      link.href = canvas.toDataURL('image/png');
      link.download = 'sathiyan_sports_attendance_qr.png';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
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
      .sheet { border: 3px solid #1976d2; border-radius: 12px; padding: 10mm 8mm; margin: 0 auto; width: 170mm; box-sizing: border-box; }
      h1 { color: #1976d2; font-size: 30pt; margin: 0 0 2mm; }
      h2 { font-size: 18pt; margin: 0 0 6mm; font-weight: 600; }
      .qr { width: 110mm; height: 110mm; margin: 0 auto 6mm; }
      .qr svg { width: 110mm; height: 110mm; display: block; }
      .steps { background: #e3f2fd; border-left: 4px solid #1976d2; border-radius: 6px; padding: 4mm 6mm; margin: 0 auto 5mm; width: 130mm; text-align: left; font-size: 13pt; }
      .steps p { margin: 1.5mm 0; }
      .post { font-size: 14pt; font-weight: 700; margin: 0 0 4mm; }
      .foot { font-size: 10pt; color: #777; }
      .foot p { margin: 1mm 0; }
    </style>
  </head>
  <body>
    <div class="sheet">
      <h1>Sathiyan Sports</h1>
      <h2>Attendance check-in</h2>
      <div class="qr">${markup}</div>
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
    // nothing external to load, but give the new document a moment to lay out before printing
    setTimeout(() => {
      printWindow.print();
      printWindow.close();
    }, 300);
  };

  useEffect(() => {
    generateUniversalQR();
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

              <Box ref={qrRef} sx={{ my: 3, display: 'inline-block', p: 2, bgcolor: '#fff', border: '2px solid #ddd', borderRadius: 2 }}>
                <QRCode value={checkInUrl} size={280} level="M" />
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
