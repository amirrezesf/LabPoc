export async function generateSampleLabReportFiles(): Promise<File[]> {
  const page1 = await renderLabPageCanvas(
    'آزمایشگاه تشخیص طبی پاستور — صفحه ۱ از ۲',
    'PATIENT: سارا محمدی   |   DATE: 1403/08/25   |   ID: LAB-84920',
    [
      ['TEST NAME', 'RESULT', 'UNIT', 'REFERENCE RANGE'],
      ['WBC (White Blood Cell)', '7.4', '10^3/uL', '4.0 - 11.0'],
      ['RBC (Red Blood Cell)', '4.65', '10^6/uL', '4.2 - 5.4'],
      ['Hemoglobin (Hb)', '13.4', 'g/dL', '12.0 - 16.0'],
      ['Hematocrit (HCT)', '40.2', '%', '36.0 - 46.0'],
      ['Platelets (PLT)', '245', '10^3/uL', '150 - 450'],
      ['Fasting Blood Sugar (FBS)', '118', 'mg/dL', '70 - 99'],
      ['HbA1c (Glycated Hb)', '6.1', '%', '4.0 - 5.6'],
      ['Urea (BUN)', '34', 'mg/dL', '15 - 45'],
      ['Creatinine', '1.05', 'mg/dL', '0.6 - 1.2'],
    ],
    'sample-lab-page-1.png'
  );

  const page2 = await renderLabPageCanvas(
    'آزمایشگاه تشخیص طبی پاستور — صفحه ۲ از ۲',
    'LIPID PROFILE & LIVER FUNCTION   |   ID: LAB-84920',
    [
      ['TEST NAME', 'RESULT', 'UNIT', 'REFERENCE RANGE'],
      ['Total Cholesterol', '228', 'mg/dL', '< 200'],
      ['Triglycerides (TG)', '175', 'mg/dL', '< 150'],
      ['HDL Cholesterol', '46', 'mg/dL', '> 40'],
      ['LDL Cholesterol', '147', 'mg/dL', '< 100'],
      ['AST (SGOT)', '22', 'U/L', '5 - 40'],
      ['ALT (SGPT)', '26', 'U/L', '5 - 40'],
      ['TSH (Thyroid)', '2.4', 'mIU/L', '0.4 - 4.2'],
      ['Vitamin D3 (25-OH)', '19', 'ng/mL', '30 - 100'],
    ],
    'sample-lab-page-2.png'
  );

  return [page1, page2];
}

function renderLabPageCanvas(
  headerTitle: string,
  subHeader: string,
  rows: string[][],
  filename: string
): Promise<File> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1000;
    canvas.height = 1200;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      reject(new Error('Canvas context unavailable'));
      return;
    }

    // Crisp lab paper white background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Header band
    ctx.fillStyle = '#0f766e';
    ctx.fillRect(48, 48, canvas.width - 96, 8);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 30px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(headerTitle, canvas.width - 56, 110);

    ctx.fillStyle = '#475569';
    ctx.font = '18px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(subHeader, 56, 160);

    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(56, 185);
    ctx.lineTo(canvas.width - 56, 185);
    ctx.stroke();

    const colX = [60, 440, 590, 740];
    let y = 240;

    rows.forEach((row, idx) => {
      if (idx === 0) {
        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(52, y - 34, canvas.width - 104, 48);
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 18px monospace';
      } else {
        if (idx % 2 === 0) {
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(52, y - 34, canvas.width - 104, 58);
        }
        ctx.fillStyle = '#1e293b';
        ctx.font = '20px monospace';
      }

      row.forEach((cell, colIdx) => {
        ctx.fillText(cell, colX[colIdx], y);
      });

      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(52, y + 24);
      ctx.lineTo(canvas.width - 52, y + 24);
      ctx.stroke();

      y += idx === 0 ? 64 : 68;
    });

    ctx.fillStyle = '#64748b';
    ctx.font = '16px sans-serif';
    ctx.fillText('Authorized Clinical Laboratory Report — Validated Digitally', 56, 1130);

    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Failed to generate sample lab image'));
        return;
      }
      resolve(new File([blob], filename, { type: 'image/png' }));
    }, 'image/png');
  });
}
