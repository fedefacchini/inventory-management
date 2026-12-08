// CSV export utilities

// Quote a value per RFC 4180 and neutralize spreadsheet formula injection.
export function escapeCsvValue(value) {
  if (value === null || value === undefined) return ''
  let str = String(value)
  // Prevent cells being interpreted as formulas when opened in Excel/Sheets
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`
  }
  if (/[",\r\n]/.test(str)) {
    str = `"${str.replace(/"/g, '""')}"`
  }
  return str
}

// columns: [{ header: string, value: (row) => any }]
export function toCsv(rows, columns) {
  const lines = [columns.map(col => escapeCsvValue(col.header)).join(',')]
  for (const row of rows) {
    lines.push(columns.map(col => escapeCsvValue(col.value(row))).join(','))
  }
  return lines.join('\r\n')
}

// Trigger a browser download. A UTF-8 BOM is prepended so Excel renders
// non-ASCII text (e.g. Japanese translations) correctly.
export function downloadCsv(filename, csv) {
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
