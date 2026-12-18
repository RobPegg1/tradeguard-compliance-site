// Fires when Supabase sends a Database Webhook for an INSERT on quote_requests.
// Builds a formatted job-spec email and sends it via Resend, so Rob gets
// something he can forward straight to a subcontractor for pricing.
//
// Required environment variables (set in Netlify site settings, not in this file):
//   RESEND_API_KEY        - API key from resend.com
//   QUOTE_WEBHOOK_SECRET   - shared secret; must match the header Supabase sends
//   NOTIFY_EMAIL_TO        - where the formatted quote email goes (e.g. robert@rlpadvisory.co.uk)
//   NOTIFY_EMAIL_FROM      - verified sending address (e.g. quotes@tradeguardcompliance.co.uk)

// Keep these labels in sync with get-a-quote.html's SERVICES list, so the
// email reads the same field names the customer actually filled in.
const SERVICE_LABELS = {
  gas_safety_cp12: {
    name: 'Gas Safety / CP12',
    fields: {
      number_of_properties: 'Number of properties needing a CP12',
      total_appliances: 'Total gas appliances to test',
      boiler_location: 'Boiler location',
    },
  },
  eicr: {
    name: 'EICR (Electrical Testing)',
    fields: {
      number_of_properties: 'Number of properties / units',
      property_type: 'Property type',
      approx_circuits: 'Approx. circuits per property',
    },
  },
  fire_risk_assessment: {
    name: 'Fire Risk Assessment',
    fields: {
      building_type: 'Building type',
      number_of_floors: 'Number of floors / storeys',
      floor_area_sqm: 'Approx. floor area (sqm)',
      existing_fra: 'Existing FRA in place?',
    },
  },
  fire_door_inspection: {
    name: 'Fire Door Inspection',
    fields: { number_of_doors: 'Number of fire doors' },
  },
  fire_extinguisher_servicing: {
    name: 'Extinguisher Servicing',
    fields: {
      number_of_extinguishers: 'Number of extinguishers',
      extinguisher_types: 'Types',
    },
  },
  pat_testing: {
    name: 'PAT Testing',
    fields: { number_of_appliances: 'Number of appliances / items' },
  },
  racking_inspection: {
    name: 'Racking Inspection (SEMA)',
    fields: {
      number_of_bays: 'Number of racking bays / runs',
      warehouse_floor_area_sqm: 'Warehouse floor area (sqm)',
    },
  },
  forklift_loler_inspection: {
    name: 'Forklift / LOLER Inspection',
    fields: {
      number_of_trucks: 'Number of trucks',
      truck_types: 'Truck type(s)',
    },
  },
  mhe_servicing: {
    name: 'MHE Servicing',
    fields: {
      number_of_units: 'Number of units',
      equipment_types: 'Equipment type(s)',
    },
  },
  loading_bay_equipment: {
    name: 'Loading Bay Equipment Servicing',
    fields: { number_of_units: 'Number of dock levellers / doors' },
  },
  emergency_lighting_testing: {
    name: 'Emergency Lighting Testing',
    fields: {
      number_of_fittings: 'Number of fittings',
      floor_area_sqm: 'Building floor area (sqm)',
    },
  },
  fire_alarm_servicing: {
    name: 'Fire Alarm Servicing',
    fields: {
      system_type: 'System type',
      number_of_zones_devices: 'Number of zones / devices (approx.)',
    },
  },
};

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderServiceBlocksHtml(serviceDetails) {
  if (!serviceDetails || typeof serviceDetails !== 'object') return '<p>No services recorded.</p>';
  const slugs = Object.keys(serviceDetails);
  if (slugs.length === 0) return '<p>No services recorded.</p>';

  return slugs
    .map((slug) => {
      const meta = SERVICE_LABELS[slug] || { name: slug, fields: {} };
      const detail = serviceDetails[slug] || {};
      const rows = Object.entries(detail)
        .filter(([, v]) => v !== '' && v !== null && v !== undefined)
        .map(([key, v]) => {
          const label = meta.fields[key] || key;
          return `<tr><td style="padding:4px 12px 4px 0; color:#5b6b7a; font-size:13.5px;">${esc(label)}</td><td style="padding:4px 0; font-weight:600; color:#0b2540; font-size:13.5px;">${esc(v)}</td></tr>`;
        })
        .join('');
      return `
        <div style="margin-bottom:16px; border:1px solid #e2e8ee; border-radius:8px; overflow:hidden;">
          <div style="background:#0b2540; color:#fff; padding:9px 14px; font-weight:700; font-size:14px;">${esc(meta.name)}</div>
          <table style="width:100%; border-collapse:collapse; padding:10px 14px;" cellpadding="0" cellspacing="0">
            <tbody style="display:block; padding:8px 14px;">
              ${rows || '<tr><td style="padding:4px 0; color:#5b6b7a; font-size:13.5px;">No quantities given</td></tr>'}
            </tbody>
          </table>
        </div>`;
    })
    .join('');
}

function renderServiceBlocksText(serviceDetails) {
  if (!serviceDetails || typeof serviceDetails !== 'object') return 'No services recorded.';
  const slugs = Object.keys(serviceDetails);
  if (slugs.length === 0) return 'No services recorded.';

  return slugs
    .map((slug) => {
      const meta = SERVICE_LABELS[slug] || { name: slug, fields: {} };
      const detail = serviceDetails[slug] || {};
      const lines = Object.entries(detail)
        .filter(([, v]) => v !== '' && v !== null && v !== undefined)
        .map(([key, v]) => `  - ${meta.fields[key] || key}: ${v}`)
        .join('\n');
      return `${meta.name}\n${lines || '  - No quantities given'}`;
    })
    .join('\n\n');
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method not allowed' };
  }

  const expectedSecret = process.env.QUOTE_WEBHOOK_SECRET;
  const providedSecret = event.headers['x-webhook-secret'] || event.headers['X-Webhook-Secret'];
  if (!expectedSecret || providedSecret !== expectedSecret) {
    return { statusCode: 401, body: 'Unauthorized' };
  }

  let payload;
  try {
    payload = JSON.parse(event.body);
  } catch (e) {
    return { statusCode: 400, body: 'Invalid JSON' };
  }

  const record = payload.record || payload.new || payload;
  if (!record || !record.property_address) {
    return { statusCode: 400, body: 'No usable record in payload' };
  }

  const subject = `New quote request — ${record.property_address.split(',')[0].slice(0, 60)}`;

  const htmlServiceBlocks = renderServiceBlocksHtml(record.service_details);
  const textServiceBlocks = renderServiceBlocksText(record.service_details);

  const html = `
    <div style="font-family: Arial, sans-serif; max-width:600px; margin:0 auto; color:#0b2540;">
      <h2 style="margin:0 0 4px;">New quote request</h2>
      <p style="margin:0 0 20px; color:#5b6b7a; font-size:13.5px;">Received ${new Date(record.created_at || Date.now()).toLocaleString('en-GB', { timeZone: 'Europe/London' })}</p>

      <table style="width:100%; border-collapse:collapse; margin-bottom:20px;">
        <tr><td style="padding:4px 12px 4px 0; color:#5b6b7a; font-size:13.5px; width:160px;">Property / site</td><td style="padding:4px 0; font-weight:600;">${esc(record.property_address)}</td></tr>
        <tr><td style="padding:4px 12px 4px 0; color:#5b6b7a; font-size:13.5px;">Site type</td><td style="padding:4px 0;">${esc(record.site_type || '-')}</td></tr>
        <tr><td style="padding:4px 12px 4px 0; color:#5b6b7a; font-size:13.5px;">Properties in scope</td><td style="padding:4px 0;">${esc(record.property_count ?? '-')}</td></tr>
        <tr><td style="padding:4px 12px 4px 0; color:#5b6b7a; font-size:13.5px;">Access</td><td style="padding:4px 0;">${esc(record.access_notes || '-')}</td></tr>
        <tr><td style="padding:4px 12px 4px 0; color:#5b6b7a; font-size:13.5px;">Timescale</td><td style="padding:4px 0;">${esc(record.timescale || '-')}</td></tr>
        <tr><td style="padding:4px 12px 4px 0; color:#5b6b7a; font-size:13.5px;">Certificate lapsed?</td><td style="padding:4px 0;">${record.cert_lapsed ? 'Yes' : 'No'}</td></tr>
        <tr><td style="padding:4px 12px 4px 0; color:#5b6b7a; font-size:13.5px;">Own branding needed?</td><td style="padding:4px 0;">${record.own_branding ? 'Yes' : 'No'}</td></tr>
      </table>

      <h3 style="margin:0 0 10px; font-size:14px; text-transform:uppercase; letter-spacing:.04em; color:#0f7a73;">Services requested</h3>
      ${htmlServiceBlocks}

      <h3 style="margin:20px 0 10px; font-size:14px; text-transform:uppercase; letter-spacing:.04em; color:#0f7a73;">Enquirer details</h3>
      <table style="width:100%; border-collapse:collapse; margin-bottom:10px;">
        <tr><td style="padding:4px 12px 4px 0; color:#5b6b7a; font-size:13.5px; width:160px;">Name</td><td style="padding:4px 0; font-weight:600;">${esc(record.contact_name)}</td></tr>
        <tr><td style="padding:4px 12px 4px 0; color:#5b6b7a; font-size:13.5px;">Phone</td><td style="padding:4px 0;">${esc(record.phone)}</td></tr>
        <tr><td style="padding:4px 12px 4px 0; color:#5b6b7a; font-size:13.5px;">Email</td><td style="padding:4px 0;">${esc(record.email)}</td></tr>
      </table>

      ${record.notes ? `<h3 style="margin:20px 0 6px; font-size:14px; text-transform:uppercase; letter-spacing:.04em; color:#0f7a73;">Notes</h3><p style="font-size:14px;">${esc(record.notes)}</p>` : ''}

      <p style="margin-top:24px; padding-top:14px; border-top:1px solid #e2e8ee; font-size:12px; color:#8a97a3;">This is an automated notification from the TradeGuard Compliance website. Forward this on to a subcontractor for pricing, or reply directly to ${esc(record.email)}.</p>
    </div>`;

  const text = `NEW QUOTE REQUEST
Received: ${new Date(record.created_at || Date.now()).toLocaleString('en-GB', { timeZone: 'Europe/London' })}

Property / site: ${record.property_address}
Site type: ${record.site_type || '-'}
Properties in scope: ${record.property_count ?? '-'}
Access: ${record.access_notes || '-'}
Timescale: ${record.timescale || '-'}
Certificate lapsed?: ${record.cert_lapsed ? 'Yes' : 'No'}
Own branding needed?: ${record.own_branding ? 'Yes' : 'No'}

SERVICES REQUESTED
${textServiceBlocks}

ENQUIRER DETAILS
Name: ${record.contact_name}
Phone: ${record.phone}
Email: ${record.email}
${record.notes ? `\nNOTES\n${record.notes}` : ''}
`;

  try {
    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.NOTIFY_EMAIL_FROM,
        to: [process.env.NOTIFY_EMAIL_TO],
        reply_to: record.email,
        subject,
        html,
        text,
      }),
    });

    if (!resendRes.ok) {
      const errBody = await resendRes.text();
      console.error('Resend error', resendRes.status, errBody);
      return { statusCode: 502, body: `Resend error: ${resendRes.status}` };
    }

    return { statusCode: 200, body: 'ok' };
  } catch (err) {
    console.error('quote-notify failed', err);
    return { statusCode: 500, body: 'Internal error' };
  }
};
