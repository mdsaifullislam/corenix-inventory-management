import React from 'react';
import { Document, Page, View, Text, Image, StyleSheet } from '@react-pdf/renderer';
import { registerQuoteFonts } from '../quote/QuoteDocument';
import type { PdfConfig } from './PdfShell';

/**
 * Product Received Receipt / Warranty Receiving Slip — handed to the
 * customer when staff approve/receive an RMA product ("Received
 * Product" stage). Typed written fields (condition, accessories,
 * customer note, estimated delivery) print from the case; blank ruled
 * lines + signature boxes are printed for handwriting.
 */

export interface RmaReceiptData {
  rmaNumber: string;
  receivedAt: string; // display date/time
  customerName: string;
  customerPhone: string;
  productName: string;
  productSku?: string | null;
  serialNumber: string;
  problemDescription: string;
  warrantyStatus: string; // display label
  statusLabel: string;
  branchName?: string | null;
  branchAddress?: string | null;
  receivedByName?: string | null;
  receivedCondition?: string | null;
  accessoriesReceived?: string | null;
  customerNote?: string | null;
  estimatedDeliveryDate?: string | null; // display date
  trackingUrl: string;
}

const INK = '#1f2937';
const MUTED = '#6b7280';
const BORDER = '#e5e7eb';

export function RmaReceiptDocument({
  data,
  config,
}: {
  data: RmaReceiptData;
  config: PdfConfig;
}) {
  registerQuoteFonts();
  const green = config.brandGreen;
  const s = StyleSheet.create({
    page: {
      paddingTop: 28,
      paddingBottom: 40,
      paddingHorizontal: 42,
      fontFamily: ['Inter', 'NotoSansBengali'],
      fontSize: 9.5,
      color: INK,
      backgroundColor: '#ffffff',
    },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
    logoText: { fontSize: 20, fontWeight: 'bold', color: green, letterSpacing: 0.5 },
    shopMeta: { textAlign: 'right', fontSize: 8.5, color: MUTED, lineHeight: 1.5, maxWidth: 320 },
    shopName: { fontSize: 11, fontWeight: 'bold', color: INK },
    greenLine: { borderBottomWidth: 2, borderBottomColor: green, marginTop: 8, marginBottom: 9 },
    titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 },
    title: { fontSize: 15, fontWeight: 'bold' },
    subtitle: { fontSize: 8.8, color: MUTED, marginTop: 2 },
    meta: { textAlign: 'right', fontSize: 9, lineHeight: 1.6, color: MUTED },
    metaStrong: { color: INK, fontWeight: 'bold' },
    grid: { flexDirection: 'row', gap: 10, marginBottom: 8 },
    box: {
      flex: 1, borderWidth: 1, borderColor: BORDER, borderRadius: 6,
      padding: 7, fontSize: 9, lineHeight: 1.45,
    },
    label: { fontSize: 7.5, color: MUTED, textTransform: 'uppercase', letterSpacing: 1, marginBottom: 3 },
    strong: { fontWeight: 'bold' },
    sectionHeading: { fontSize: 10.5, fontWeight: 'bold', marginTop: 6, marginBottom: 4 },
    fieldBox: {
      borderWidth: 1, borderColor: BORDER, borderRadius: 6,
      padding: 7, marginBottom: 6, fontSize: 9, lineHeight: 1.45,
    },
    writeLine: { borderBottomWidth: 1, borderBottomColor: '#d1d5db', height: 17 },
    writeLineTall: { borderBottomWidth: 1, borderBottomColor: '#d1d5db', height: 18 },
    tracking: {
      borderWidth: 1, borderColor: green, borderRadius: 6, backgroundColor: '#f0fdf4',
      padding: 8, marginTop: 4, fontSize: 9, lineHeight: 1.55,
    },
    signatures: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 38 },
    signature: { width: '42%' },
    signatureLine: { borderTopWidth: 1, borderTopColor: INK, width: '100%', paddingTop: 4 },
    signatureText: { fontSize: 8.5, textAlign: 'center', color: INK },
    signatureSub: { fontSize: 7.8, textAlign: 'center', color: MUTED, marginTop: 1 },
    footer: {
      position: 'absolute', bottom: 22, left: 42, right: 42,
      flexDirection: 'row', justifyContent: 'space-between',
      borderTopWidth: 1, borderTopColor: BORDER, paddingTop: 7,
      fontSize: 8, color: MUTED,
    },
  });

  // A typed written field prints its text; an empty one prints ruled
  // lines so staff/customer can write on the printed receipt instead.
  const WrittenField = ({
    label,
    value,
    lines = 1,
  }: {
    label: string;
    value?: string | null;
    lines?: number;
  }) => (
    <View style={s.fieldBox} wrap={false}>
      <Text style={s.label}>{label}</Text>
      {value?.trim() ? (
        <Text>{value.trim()}</Text>
      ) : (
        Array.from({ length: lines }).map((_, i) => (
          <View key={i} style={lines > 1 ? s.writeLineTall : s.writeLine} />
        ))
      )}
    </View>
  );

  return (
    <Document title={`Product Received Receipt ${data.rmaNumber}`} author={config.shopName}>
      <Page size="A4" style={s.page}>
        <View style={s.header}>
          <View>
            {config.logoPath ? (
              // eslint-disable-next-line jsx-a11y/alt-text
              <Image src={config.logoPath} style={{ height: 36, objectFit: 'contain' }} />
            ) : (
              <Text style={s.logoText}>{config.logoText || config.shopName}</Text>
            )}
          </View>
          <View style={s.shopMeta}>
            <Text style={s.shopName}>{config.shopName}</Text>
            {config.address ? <Text>{config.address}</Text> : null}
            {config.phones.length ? <Text>Mobile: {config.phones.join(', ')}</Text> : null}
            {config.email ? <Text>{config.email}</Text> : null}
            {config.website ? <Text>{config.website}</Text> : null}
          </View>
        </View>
        <View style={s.greenLine} />

        <View style={s.titleRow}>
          <View>
            <Text style={s.title}>Product Received Receipt</Text>
            <Text style={s.subtitle}>Warranty Receiving Slip — please keep this receipt for pickup</Text>
          </View>
          <View style={s.meta}>
            <Text>
              RMA No: <Text style={s.metaStrong}>{data.rmaNumber}</Text>
            </Text>
            <Text>Received: {data.receivedAt}</Text>
            <Text>
              Status: <Text style={s.metaStrong}>{data.statusLabel}</Text>
            </Text>
          </View>
        </View>

        <View style={s.grid}>
          <View style={s.box}>
            <Text style={s.label}>Customer</Text>
            <Text style={s.strong}>{data.customerName}</Text>
            <Text>{data.customerPhone}</Text>
          </View>
          <View style={s.box}>
            <Text style={s.label}>Received At</Text>
            <Text style={s.strong}>{data.branchName || config.shopName}</Text>
            {data.branchAddress ? <Text>{data.branchAddress}</Text> : null}
            {data.receivedByName ? <Text>Received by: {data.receivedByName}</Text> : null}
          </View>
        </View>

        <View style={s.box}>
          <Text style={s.label}>Product Received</Text>
          <Text style={s.strong}>{data.productName}</Text>
          {data.productSku ? <Text>SKU: {data.productSku}</Text> : null}
          <Text>
            Serial Number: <Text style={s.strong}>{data.serialNumber}</Text>
          </Text>
          <Text>Warranty Status: {data.warrantyStatus}</Text>
          <Text>Reported Problem: {data.problemDescription}</Text>
        </View>

        <Text style={s.sectionHeading}>Receiving Details</Text>
        <WrittenField label="Product Condition (as received)" value={data.receivedCondition} lines={2} />
        <WrittenField
          label="Accessories Received (charger / cable / box / others)"
          value={data.accessoriesReceived}
          lines={2}
        />
        <WrittenField label="Customer Note" value={data.customerNote} lines={2} />

        <View style={s.grid}>
          <View style={s.box}>
            <Text style={s.label}>Estimated Delivery Date</Text>
            {data.estimatedDeliveryDate ? (
              <Text style={s.strong}>{data.estimatedDeliveryDate}</Text>
            ) : (
              <View style={s.writeLine} />
            )}
          </View>
          <View style={s.box}>
            <Text style={s.label}>Additional Note (handwritten)</Text>
            <View style={s.writeLine} />
            <View style={s.writeLine} />
          </View>
        </View>

        <View style={s.tracking} wrap={false}>
          <Text style={s.strong}>Track your warranty service</Text>
          <Text>
            Visit {data.trackingUrl} and enter RMA No {data.rmaNumber} (or your serial number) to
            see the live status. Please bring this receipt when collecting your product.
          </Text>
        </View>

        <View style={s.signatures} wrap={false}>
          <View style={s.signature}>
            <View style={s.signatureLine}>
              <Text style={s.signatureText}>Customer Signature</Text>
              <Text style={s.signatureSub}>{data.customerName}</Text>
            </View>
          </View>
          <View style={s.signature}>
            <View style={s.signatureLine}>
              <Text style={s.signatureText}>Received By (Signature &amp; Seal)</Text>
              <Text style={s.signatureSub}>
                {data.receivedByName || config.shopName}
              </Text>
            </View>
          </View>
        </View>

        <View style={s.footer} fixed>
          <Text>
            {config.shopName}
            {config.phones.length ? ` · ${config.phones[0]}` : ''}
            {config.website ? ` · ${config.website}` : ''}
          </Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
