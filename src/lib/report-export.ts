import { Platform } from 'react-native';

import { groupCompletedTasksByDate } from '@/lib/completed-task-dates';
import { formatPhotoAddress, formatPhotoCaptureTime } from '@/lib/task-photos';
import {
  formatMoney, formatWageDays, formatWageHours, formatWageLinePeriod, formatWageRate, type SalarySummary,
} from '@/lib/wages';
import { BUSINESS_TIMEZONE, LATE_GRACE_MINUTES, WORK_START_HOUR } from '@/lib/work-hours';
import type { AttendanceReport } from '@/types/reports';

/** Searchable A4 PDF with repeated table headings and numbered pages. */
export async function attendanceReportPdf(report: AttendanceReport, wages?: SalarySummary) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([
    // Use the portable build so Metro never selects jsPDF's Node-only entry.
    import('jspdf/dist/jspdf.es.min.js'), import('jspdf-autotable'),
  ]);
  const pdf = new jsPDF({ format: 'a4', unit: 'mm', compress: true });
  const ink: [number, number, number] = [26, 43, 62];
  const generated = new Date().toLocaleString('en-GB', { timeZone: BUSINESS_TIMEZONE });
  const time = (value: string | null) => value
    ? new Date(value).toLocaleTimeString('en-GB', {
      timeZone: BUSINESS_TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }) : '—';
  pdf.setProperties({ title: `Attendance report - ${report.employee.full_name}`, author: 'Prime Build Work Limited' });
  pdf.setFillColor(...ink);
  pdf.rect(0, 0, 210, 32, 'F');
  pdf.setTextColor(255, 255, 255);
  pdf.setFontSize(10);
  pdf.text('PRIME BUILD WORK LIMITED', 16, 12);
  pdf.setFontSize(22);
  pdf.text('Attendance report', 16, 24);
  autoTable(pdf, {
    startY: 39, margin: { left: 16, right: 16 }, theme: 'plain',
    styles: { fontSize: 11, textColor: ink, cellPadding: 2, overflow: 'linebreak' },
    body: [[report.employee.full_name], [report.periodLabel]],
    didParseCell: (data) => {
      if (data.row.index === 0) data.cell.styles.fontStyle = 'bold';
    },
  });
  const tableEnd = () => (pdf as typeof pdf & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  const margin = { top: 20, left: 16, right: 16, bottom: 22 };
  autoTable(pdf, {
    startY: tableEnd() + 5, margin: { top: 20, left: 16, right: 16, bottom: 22 }, theme: 'grid',
    head: [['Attendance summary', 'Value', 'Task summary', 'Value']],
    body: [
      ['Days present', String(report.daysPresent), 'Tasks assigned', String(report.totalAssigned)],
      ['Total hours', report.totalHours.toFixed(2), 'Tasks completed', String(report.totalCompleted)],
      ['Regular hours', report.regularHours.toFixed(2), 'Completion rate', `${Math.round(report.completionRate)}%`],
      ['Overtime hours', report.overtimeHours.toFixed(2), '', ''],
      ...(report.unpaidLunchHours > 0 ? [['Unpaid lunch hours', report.unpaidLunchHours.toFixed(2), '', '']] : []),
      ['Late arrivals', String(report.lateArrivalCount), '', ''],
      ['Absences', String(report.absenceCount), '', ''],
    ],
    styles: { fontSize: 9, cellPadding: 3, textColor: ink, lineColor: [221, 227, 233] },
    headStyles: { fillColor: ink },
  });
  autoTable(pdf, {
    startY: tableEnd() + 8, margin: { top: 20, left: 16, right: 16, bottom: 22 },
    head: [['Date', 'Clock in', 'Clock out', 'Total hrs', 'Regular', 'Overtime', 'Unpaid lunch', 'Status']],
    body: report.days.length ? report.days.map(day => [
      day.date, time(day.clockInTime), time(day.clockOutTime),
      day.totalHours.toFixed(2), day.regularHours.toFixed(2), day.overtimeHours.toFixed(2),
      day.unpaidLunchHours.toFixed(2),
      day.isPresent ? (day.isLate ? 'Late' : 'On time')
        : day.isNonWorkingDay ? 'Non-working day' : day.isWeekday ? 'Absent' : 'Weekend',
    ]) : [['No attendance records in this period.', '', '', '', '', '', '', '']],
    theme: 'striped', styles: { fontSize: 8, cellPadding: 2.5, textColor: ink },
    headStyles: { fillColor: ink }, alternateRowStyles: { fillColor: [243, 246, 249] }, rowPageBreak: 'avoid',
  });
  if (wages) {
    const employee = wages.employees.find(({ employee_id }) => employee_id === report.employee.id);
    const totals = employee
      ? [
        [`${employee.days_present} days present`, formatWageHours(employee.regular_hours, employee.overtime_hours)],
        ['Employee total', employee.has_wage ? formatMoney(employee.total) : 'Wage not set'],
      ]
      : [];
    if (employee && (employee.unrated_days > 0 || employee.unrated_hours > 0)) {
      totals.push(['Work without a rate', `${employee.unrated_days} days present, ${employee.unrated_hours.toFixed(2)} hrs`]);
    }
    if (wages.employees.length === 0) totals.push(['No active employees.', '']);
    autoTable(pdf, {
      startY: tableEnd() + 8, margin, theme: 'grid',
      head: [['Wages', `${report.startDate} to ${report.endDate}`]],
      body: [...totals, ['Grand total for active employees', formatMoney(wages.grand_total)]],
      styles: { fontSize: 9, cellPadding: 3, textColor: ink },
      headStyles: { fillColor: ink },
    });
    if (employee?.lines.length) {
      autoTable(pdf, {
        startY: tableEnd() + 2, margin, theme: 'striped',
        head: [['Rate period', 'Days / hours worked', 'Rate', 'Pay']],
        body: employee.lines.map((line) => [
          formatWageLinePeriod(line),
          `${formatWageDays(line)}\n${formatWageHours(line.regular_hours, line.overtime_hours)}`,
          formatWageRate(line),
          formatMoney(line.total),
        ]),
        styles: { fontSize: 9, cellPadding: 3, textColor: ink, overflow: 'linebreak' },
        headStyles: { fillColor: ink }, rowPageBreak: 'avoid',
      });
    }
  }

  const groups = groupCompletedTasksByDate(report.completedTasks, BUSINESS_TIMEZONE);
  autoTable(pdf, {
    startY: tableEnd() + 8, margin, theme: 'plain', head: [['Completed tasks']],
    body: groups.length ? [] : [['No tasks were completed in this period.']],
    headStyles: { fillColor: ink }, styles: { fontSize: 10, textColor: ink },
  });

  for (const group of groups) {
    for (const task of group.tasks) {
      autoTable(pdf, {
        startY: tableEnd() + 4, margin, theme: 'grid',
        head: [[task.title, group.date === 'unknown' ? 'Completion date unavailable' : group.date]],
        body: [[task.siteAddress, task.photos.length ? `${task.photos.length} completion photo(s)` : 'No photos']],
        styles: { fontSize: 9, cellPadding: 3, textColor: ink }, headStyles: { fillColor: ink },
        rowPageBreak: 'avoid',
      });
      for (const [index, photo] of task.photos.entries()) {
        let image: { bytes: Uint8Array; width: number; height: number } | undefined;
        if (photo.url) {
          try {
            const response = await fetch(photo.url);
            if (response.ok) {
              const bytes = new Uint8Array(await response.arrayBuffer());
              const properties = pdf.getImageProperties(bytes);
              const scale = Math.min(84 / properties.width, 58 / properties.height);
              image = { bytes, width: properties.width * scale, height: properties.height * scale };
            }
          } catch {
            // Keep the task and its audit details if the picture cannot be embedded.
          }
        }
        const lines = [`${task.title} · Photo ${index + 1}`];
        if (!image) lines.push('Photo unavailable');
        if (photo.audit) {
          lines.push(formatPhotoCaptureTime(photo.audit), formatPhotoAddress(photo.audit));
          if (photo.audit.latitude !== null && photo.audit.longitude !== null) {
            lines.push(`${photo.audit.latitude.toFixed(6)}, ${photo.audit.longitude.toFixed(6)}`);
          }
        }
        autoTable(pdf, {
          startY: tableEnd(), margin, theme: 'grid', body: [[lines.join('\n')]],
          styles: {
            fontSize: 9, cellPadding: { top: image ? image.height + 5 : 3, bottom: 3, left: 3, right: 3 },
            textColor: ink, overflow: 'linebreak',
          },
          rowPageBreak: 'avoid',
          didDrawCell: ({ cell }) => {
            if (!image) return;
            try {
              pdf.addImage(image.bytes, '', cell.x + 3, cell.y + 3, image.width, image.height, photo.id, 'FAST');
            } catch {
              pdf.text('Photo unavailable', cell.x + 3, cell.y + 8);
            }
          },
        });
      }
    }
  }
  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    pdf.setPage(page);
    pdf.setFontSize(8);
    pdf.setTextColor(93, 109, 126);
    if (page > 1) pdf.text('PRIME BUILD WORK LIMITED  /  ATTENDANCE REPORT', 16, 12);
    pdf.setDrawColor(221, 227, 233);
    pdf.line(16, 277, 194, 277);
    pdf.setFontSize(7);
    pdf.text(`Times: ${BUSINESS_TIMEZONE}. Late after ${WORK_START_HOUR}:00 + ${LATE_GRACE_MINUTES} min. Hours shown to 2 decimals.`, 16, 282);
    pdf.text(`Generated ${generated} (${BUSINESS_TIMEZONE})`, 16, 287);
    pdf.text(`Page ${page} of ${pages}`, 194, 287, { align: 'right' });
  }
  return pdf.output('arraybuffer');
}

export async function downloadAttendanceReport(report: AttendanceReport, wages?: SalarySummary) {
  const data = await attendanceReportPdf(report, wages);
  const filename = `attendance-${report.employee.id}-${report.days[0]?.date ?? 'report'}-${report.days.at(-1)?.date ?? 'summary'}.pdf`;
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  const { File, Paths } = await import('expo-file-system');
  const Sharing = await import('expo-sharing');
  if (!await Sharing.isAvailableAsync()) throw new Error('File sharing is unavailable on this device.');
  const file = new File(Paths.cache, filename);
  file.write(new Uint8Array(data));
  await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'Save attendance report' });
}
