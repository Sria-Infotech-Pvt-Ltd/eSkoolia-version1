'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'react-toastify';
import { ArrowLeft, Save } from 'lucide-react';
import { AuthImage } from '@/components/shared/AuthImage';
import { getPlans } from '@/lib/api/super-admin/billing';
import { getSchool, getSchoolFormChoices, updateSchool, uploadSchoolLogo } from '@/lib/api/super-admin/schools';
import type { SchoolTenant, SubscriptionPlan, TenantBillingCycle } from '@/types/super-admin';
import { INDIAN_STATE_OPTIONS, matchStateNameToCode, MEDIUM_OF_INSTRUCTION_OPTIONS, OWNER_ROLES } from '@/lib/school-choices';

/** A number, or null for "as the plan says". */
const numberOrPlan = (value: string) => (value === '' ? null : Number(value));

// ── Style helpers ─────────────────────────────────────────────────────────────
const inputCls =
  'h-9 w-full rounded-lg border border-[var(--bd-2)] bg-[var(--bg-1)] px-3 text-[13px] text-[var(--ink-1)] outline-none transition ' +
  'focus:border-[var(--pu)] focus:shadow-[0_0_0_3px_rgba(109,74,255,.12)] placeholder:text-[var(--ink-4)]';
const selectCls =
  'h-9 w-full rounded-lg border border-[var(--bd-2)] bg-[var(--bg-1)] px-3 text-[13px] text-[var(--ink-1)] outline-none transition ' +
  'focus:border-[var(--pu)] focus:shadow-[0_0_0_3px_rgba(109,74,255,.12)]';
const monoInputCls = inputCls + ' font-mono uppercase tracking-wider';
const labelCls = 'mb-1 block text-[11.5px] font-[550] text-[var(--ink-2)]';

function SectionHead({ num, children }: { num: string; children: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-center gap-3">
      <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-[var(--pu-tint)] text-[11px] font-[700] text-[var(--pu-deep)]">
        {num}
      </span>
      <h3 className="text-[13px] font-[650] text-[var(--ink-1)]">{children}</h3>
    </div>
  );
}

function Field({ label, required, span, children }: {
  label: string; required?: boolean; span?: string; children: React.ReactNode;
}) {
  return (
    <div className={span ? `col-span-${span}` : ''}>
      <label className={labelCls}>
        {label}{required && <span className="ml-0.5 text-[var(--danger)]">*</span>}
      </label>
      {children}
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────
export default function EditSchoolPage({ params }: { params: { tenantId: string } }) {
  const { tenantId } = params;
  const router = useRouter();

  const [loading, setLoading]   = useState(true);
  const [saving,  setSaving]    = useState(false);
  const [school,  setSchool]    = useState<SchoolTenant | null>(null);
  const [plans,   setPlans]     = useState<SubscriptionPlan[]>([]);
  const [types,   setTypes]     = useState<string[]>([]);
  useEffect(() => {
    getPlans().then(({ plans: all }) => setPlans(all)).catch(() => {}); // the school's own plan is in the list either way
    getSchoolFormChoices().then((choices) => setTypes(choices.school_types)).catch(() => {});
  }, []);

  // Flat form state — mirrors SchoolTenantUpdateSerializer fields
  const [form, setForm] = useState({
    name:              '',
    short_code:        '',
    subdomain_url:     '',
    plan:              'trial',
    status:            'active',
    api_access:        true,
    board:             'OTHER',
    state:             '',
    region:            '',
    gst_registered:    'yes',
    gstin:             '',
    pan:               '',
    udise_code:        '',
    seats:             '',
    shard_region:      '',
    storage_region:    '',
    backup_retention:  '30',
    sso_method:        'native',
    // Contact & address
    principal_name:    '',
    principal_email:   '',
    principal_phone:   '',
    principal_designation: '',
    alternate_contact: '',
    owner_role:        '',
    school_phone:      '',
    school_email:      '',
    website:           '',
    campus_address:    '',
    city:              '',
    pin_code:          '',
    country:           'India',
    // Identity extras
    school_type:            '',
    medium_of_instruction:  '',
    year_established:       '',
    motto:                  '',
    affiliation_number:     '',
    affiliation_valid_till: '',
    logo_url:                '',
    brand_color:             '',
    // Plan and limits; empty = as the plan says
    billing_cycle:          'annual',
    trial_days:             '',
    go_live_date:           '',
    student_seat_limit:     '',
    staff_seat_limit:       '',
    storage_cap_gb:         '',
  });

  const set = (k: keyof typeof form, v: string | boolean) =>
    setForm(f => ({ ...f, [k]: v }));

  // Load school data on mount
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getSchool(tenantId);
      setSchool(data);
      setForm({
        name:             data.name             ?? '',
        short_code:       data.short_code       ?? '',
        subdomain_url:    data.subdomain_url     ?? '',
        plan:             data.plan             ?? 'trial',
        status:           data.status           ?? 'active',
        api_access:       data.api_access       ?? true,
        board:            data.board            ?? 'OTHER',
        state:            matchStateNameToCode(data.state) ?? data.state ?? '',
        region:           (data.region as string) ?? '',
        gst_registered:   data.gstin ? 'yes' : 'no',
        gstin:            data.gstin            ?? '',
        pan:              data.pan              ?? '',
        udise_code:       data.udiseCode || data.udise_code || '',
        seats:            data.seats != null ? String(data.seats) : '',
        shard_region:     data.shard_region     ?? '',
        storage_region:   data.storage_region   ?? '',
        backup_retention: data.backup_retention != null ? String(data.backup_retention) : '30',
        sso_method:       data.sso_method       ?? 'native',
        principal_name:         data.principal_name         ?? '',
        principal_email:        data.principal_email        ?? '',
        principal_phone:        data.principal_phone        ?? '',
        principal_designation:  data.principal_designation  ?? '',
        alternate_contact:      data.alternate_contact      ?? '',
        owner_role:             data.owner_role             ?? '',
        school_phone:           data.school_phone           ?? '',
        school_email:           data.school_email           ?? '',
        website:                data.website                ?? '',
        campus_address:         data.campus_address         ?? '',
        city:                   data.city                   ?? '',
        pin_code:               data.pin_code                ?? '',
        country:                data.country                || 'India',
        school_type:            data.school_type            ?? '',
        medium_of_instruction:  data.medium_of_instruction  ?? '',
        year_established:       data.year_established != null ? String(data.year_established) : '',
        motto:                  data.motto                  ?? '',
        affiliation_number:     data.affiliation_number     ?? '',
        affiliation_valid_till: data.affiliation_valid_till ?? '',
        logo_url:               data.logo_url               ?? '',
        brand_color:            data.brand_color            ?? '',
        billing_cycle:          data.billing_cycle          ?? 'annual',
        trial_days:             data.trial_days != null ? String(data.trial_days) : '',
        go_live_date:           data.go_live_date           ?? '',
        student_seat_limit:     data.student_seat_limit != null ? String(data.student_seat_limit) : '',
        staff_seat_limit:       data.staff_seat_limit != null ? String(data.staff_seat_limit) : '',
        storage_cap_gb:         data.storage_cap_gb != null ? String(data.storage_cap_gb) : '',
      });
    } catch {
      toast.error('Could not load school data.');
      router.replace('/super-admin/schools');
    } finally {
      setLoading(false);
    }
  }, [tenantId, router]);

  useEffect(() => { void load(); }, [load]);

  const changeLogo = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      set('logo_url', (await uploadSchoolLogo(tenantId, file)).logo_url);
      toast.success('Logo saved.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The logo was not saved.');
    } finally {
      input.value = '';
    }
  };

  const handleSave = async () => {
    if (!form.name.trim()) { toast.error('School name is required.'); return; }
    setSaving(true);
    try {
      await updateSchool(tenantId, {
        name:             form.name.trim()            || undefined,
        short_code:       form.short_code.trim()      || undefined,
        subdomain_url:    form.subdomain_url.trim()   || undefined,
        plan:             form.plan   as SchoolTenant['plan'],
        status:           form.status as SchoolTenant['status'],
        api_access:       form.api_access,
        board:            form.board  as SchoolTenant['board'],
        state:            form.state            || undefined,
        region:           (form.region          || undefined) as SchoolTenant['region'],
        gstin:            form.gst_registered === 'yes' ? form.gstin.toUpperCase() : '',
        pan:              form.pan.toUpperCase(),
        udiseCode:        form.udise_code,
        seats:            form.seats ? Number(form.seats) : undefined,
        shard_region:     form.shard_region     || undefined,
        storage_region:   form.storage_region   || undefined,
        backup_retention: form.backup_retention ? Number(form.backup_retention) : undefined,
        sso_method:       form.sso_method       || undefined,
        principal_name:         form.principal_name.trim(),
        principal_email:        form.principal_email.trim(),
        principal_phone:        form.principal_phone.trim(),
        principal_designation:  form.principal_designation.trim(),
        alternate_contact:      form.alternate_contact.trim(),
        owner_role:             form.owner_role,
        school_phone:            form.school_phone.trim(),
        school_email:            form.school_email.trim(),
        website:                 form.website.trim(),
        campus_address:          form.campus_address.trim(),
        city:                    form.city.trim(),
        pin_code:                form.pin_code.trim(),
        country:                 form.country.trim()              || undefined,
        school_type:             form.school_type                 || undefined,
        medium_of_instruction:   form.medium_of_instruction,
        year_established:       form.year_established ? Number(form.year_established) : null,
        motto:                   form.motto,
        affiliation_number:      form.affiliation_number.trim(),
        affiliation_valid_till:  form.affiliation_valid_till       || null,
        brand_color:             form.brand_color.trim()          || undefined,
        billing_cycle:           form.billing_cycle as TenantBillingCycle,
        ...(form.trial_days === (school?.trial_days != null ? String(school.trial_days) : '') ? {} : { trial_days: numberOrPlan(form.trial_days) }),
        go_live_date:            form.go_live_date                || null,
        student_seat_limit:      numberOrPlan(form.student_seat_limit),
        staff_seat_limit:        numberOrPlan(form.staff_seat_limit),
        storage_cap_gb:          numberOrPlan(form.storage_cap_gb),
      });
      toast.success(`${form.name} updated successfully.`);
      router.push('/super-admin/schools');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <p className="text-sm text-[var(--ink-3)]">Loading school data…</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">

      {/* ── Header ────────────────────────────────────────────────────── */}
      <div>
        <button
          onClick={() => router.back()}
          className="mb-3 inline-flex items-center gap-1.5 text-xs font-[550] text-[var(--ink-3)] hover:text-[var(--ink-1)] transition-colors"
        >
          <ArrowLeft size={13} /> Back to Schools
        </button>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-[550] uppercase tracking-widest text-[var(--ink-3)]">
              <span className="font-serif italic font-light">School Tenancy</span> · Edit
            </p>
            <h1 className="mt-0.5 text-2xl font-bold text-[var(--ink-1)]">Edit School</h1>
            <p className="mt-1 font-mono text-[11.5px] text-[var(--ink-3)]">{tenantId}</p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => router.back()}
              disabled={saving}
              className="rounded-xl border border-[var(--bd)] px-4 py-2 text-sm font-[550] text-[var(--ink-2)] hover:bg-[var(--bg-3)] disabled:opacity-50 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={saving || !form.name.trim()}
              className="inline-flex items-center gap-2 rounded-xl bg-[var(--pu)] px-4 py-2 text-sm font-[600] text-white hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
              <Save size={14} />
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </div>
      </div>

      {/* ── 01 Basic identity ─────────────────────────────────────────── */}
      <div className="sa-panel p-5">
        <SectionHead num="01">Basic identity</SectionHead>
        <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
          <Field label="School name" required span="2">
            <input className={inputCls} value={form.name}
              onChange={e => set('name', e.target.value)} placeholder="e.g. Delhi Public School" />
          </Field>
          <Field label="Short code">
            <input className={monoInputCls} value={form.short_code}
              onChange={e => set('short_code', e.target.value.toUpperCase())} placeholder="DPS" maxLength={10} />
          </Field>
          <Field label="Subdomain URL">
            <input className={inputCls} value={form.subdomain_url}
              onChange={e => set('subdomain_url', e.target.value.toLowerCase())} placeholder="dps-noida" maxLength={63} />
          </Field>
        </div>
      </div>

      {/* ── 02 Plan & status ──────────────────────────────────────────── */}
      <div className="sa-panel p-5">
        <SectionHead num="02">Plan &amp; status</SectionHead>
        <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
          <Field label="Plan">
            <select className={selectCls} value={form.plan} onChange={e => set('plan', e.target.value)} title="Plan">
              {[...new Map([['trial', 'Trial'], ['custom', 'Custom'], [form.plan, form.plan], ...plans.map((plan) => [plan.code, plan.name] as [string, string])] as [string, string][])]
                .map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </Field>
          <Field label="Status">
            <select className={selectCls} value={form.status} onChange={e => set('status', e.target.value)} title="Status">
              <option value="pending">Pending</option>
              <option value="provisioning">Provisioning</option>
              <option value="onboarding">Onboarding</option>
              <option value="active">Active</option>
              <option value="trial">Trial</option>
              <option value="suspended">Suspended</option>
              <option value="archived">Archived</option>
            </select>
          </Field>
          <Field label="Seats (licensed)">
            <input type="number" className={inputCls} value={form.seats}
              onChange={e => set('seats', e.target.value)} placeholder="500" min={0} />
          </Field>
          <Field label="Billed">
            <select className={selectCls} value={form.billing_cycle} onChange={e => set('billing_cycle', e.target.value)} title="Billed">
              <option value="annual">Yearly</option>
              <option value="half_yearly">Half-yearly</option>
              <option value="quarterly">Quarterly</option>
              <option value="monthly">Monthly</option>
            </select>
          </Field>
          <Field label="Go-live date">
            <input type="date" className={inputCls} title="Go-live date" value={form.go_live_date} onChange={e => set('go_live_date', e.target.value)} />
          </Field>
          <Field label="Free trial (days)">
            <input type="number" className={inputCls} title="Free trial" value={form.trial_days} onChange={e => set('trial_days', e.target.value)} placeholder="No trial" min={0} max={365} />
          </Field>
          {([['student_seat_limit', 'Student limit', 'default_student_seats'], ['staff_seat_limit', 'Staff limit', 'default_staff_seats'], ['storage_cap_gb', 'Storage limit (GB)', 'default_storage_gb']] as const).map(([key, label, planned]) => (
            <Field key={key} label={label}>
              <input type="number" className={inputCls} title={label} value={form[key]} onChange={e => set(key, e.target.value)} min={0}
                placeholder={`As in the plan: ${plans.find((plan) => plan.code === form.plan)?.[planned] || 'no limit'}`} />
            </Field>
          ))}
          <Field label="API access">
            <select className={selectCls} value={form.api_access ? 'yes' : 'no'}
              onChange={e => set('api_access', e.target.value === 'yes')} title="API access">
              <option value="yes">Enabled</option>
              <option value="no">Disabled</option>
            </select>
          </Field>
        </div>
      </div>

      {/* ── 03 Academic & geography ───────────────────────────────────── */}
      <div className="sa-panel p-5">
        <SectionHead num="03">Academic &amp; geography</SectionHead>
        <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
          <Field label="Board">
            <select className={selectCls} value={form.board} onChange={e => set('board', e.target.value)} title="Board">
              <option value="CBSE">CBSE</option>
              <option value="ICSE">ICSE</option>
              <option value="SSC_TG">SSC TG</option>
              <option value="SSC_AP">SSC AP</option>
              <option value="OTHER">Other</option>
            </select>
          </Field>
          <Field label="State">
            <select className={selectCls} value={form.state} onChange={e => set('state', e.target.value)} title="State">
              <option value="">— Select —</option>
              {INDIAN_STATE_OPTIONS.map(({ code, name }) => <option key={code} value={code}>{name} ({code})</option>)}
            </select>
          </Field>
          <Field label="Region">
            <select className={selectCls} value={form.region} onChange={e => set('region', e.target.value)} title="Region">
              <option value="">— Select —</option>
              <option value="north">North</option>
              <option value="south">South</option>
              <option value="east">East</option>
              <option value="west">West</option>
              <option value="northeast">North East</option>
            </select>
          </Field>
          <Field label="UDISE Code">
            <input className={monoInputCls} value={form.udise_code}
              onChange={e => set('udise_code', e.target.value.replace(/\D/g, ''))} placeholder="36201012801" maxLength={11} inputMode="numeric" />
          </Field>
        </div>
      </div>

      {/* ── 04 GST & legal ────────────────────────────────────────────── */}
      <div className="sa-panel p-5">
        <SectionHead num="04">GST &amp; legal</SectionHead>
        <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
          <Field label="GST registration">
            <select className={selectCls} value={form.gst_registered} title="GST registration"
              onChange={e => set('gst_registered', e.target.value)}>
              <option value="yes">GST-registered</option>
              <option value="no">Unregistered (exempt)</option>
            </select>
          </Field>
          {form.gst_registered === 'yes' && (
            <Field label="GSTIN">
              <input className={monoInputCls} value={form.gstin} title="GSTIN"
                onChange={e => set('gstin', e.target.value.toUpperCase())} placeholder="36AAACE9988K1ZR" maxLength={15} />
            </Field>
          )}
          <Field label="PAN">
            <input className={monoInputCls} value={form.pan}
              onChange={e => set('pan', e.target.value.toUpperCase())} placeholder="AAACE9988K" maxLength={10} />
          </Field>
        </div>
      </div>

      {/* ── 05 Technical / infrastructure ─────────────────────────────── */}
      <div className="sa-panel p-5">
        <SectionHead num="05">Technical &amp; infrastructure</SectionHead>
        <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
          <Field label="Shard region">
            <select className={selectCls} value={form.shard_region} onChange={e => set('shard_region', e.target.value)} title="Shard region">
              <option value="">— Select —</option>
              <option value="ap-south-1">Asia Pacific — Mumbai (ap-south-1)</option>
              <option value="ap-southeast-1">Asia Pacific — Singapore (ap-southeast-1)</option>
              <option value="us-east-1">US East — N. Virginia (us-east-1)</option>
              <option value="eu-west-1">Europe — Ireland (eu-west-1)</option>
            </select>
          </Field>
          <Field label="Storage region">
            <select className={selectCls} value={form.storage_region} onChange={e => set('storage_region', e.target.value)} title="Storage region">
              <option value="">— Select —</option>
              <option value="ap-south-1">Asia Pacific — Mumbai (ap-south-1)</option>
              <option value="ap-southeast-1">Asia Pacific — Singapore (ap-southeast-1)</option>
              <option value="us-east-1">US East — N. Virginia (us-east-1)</option>
              <option value="eu-west-1">Europe — Ireland (eu-west-1)</option>
            </select>
          </Field>
          <Field label="SSO method">
            <select className={selectCls} value={form.sso_method} onChange={e => set('sso_method', e.target.value)} title="SSO method">
              <option value="native">Native (username/password)</option>
              <option value="google">Google OAuth</option>
              <option value="microsoft">Microsoft OAuth</option>
              <option value="saml">SAML 2.0</option>
            </select>
          </Field>
          <Field label="Backup retention (days)">
            <input type="number" className={inputCls} value={form.backup_retention}
              onChange={e => set('backup_retention', e.target.value)} placeholder="30" min={1} max={365} />
          </Field>
        </div>
      </div>

      {/* ── 06 Contact & address ──────────────────────────────────────── */}
      <div className="sa-panel p-5">
        <SectionHead num="06">Contact &amp; address</SectionHead>
        <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
          <Field label="Principal name">
            <input className={inputCls} value={form.principal_name}
              onChange={e => set('principal_name', e.target.value)} placeholder="Dr. Anjali Rao" />
          </Field>
          <Field label="Principal email">
            <input type="email" className={inputCls} value={form.principal_email}
              onChange={e => set('principal_email', e.target.value)} placeholder="principal@school.edu" />
          </Field>
          <Field label="Principal phone">
            <input className={inputCls} value={form.principal_phone}
              onChange={e => set('principal_phone', e.target.value)} placeholder="+91 98765 43210" />
          </Field>
          <Field label="Designation">
            <input className={inputCls} value={form.principal_designation} maxLength={50}
              onChange={e => set('principal_designation', e.target.value)} placeholder="Principal" />
          </Field>
          <Field label="Alternate contact">
            <input className={inputCls} value={form.alternate_contact} maxLength={20}
              onChange={e => set('alternate_contact', e.target.value)} placeholder="98765 43211" />
          </Field>
          <Field label="Owner role at school">
            <select title="Owner role at school" className={inputCls} value={form.owner_role} onChange={e => set('owner_role', e.target.value)}>
              <option value="">Not set</option>
              {OWNER_ROLES.map(role => <option key={role}>{role}</option>)}
            </select>
          </Field>
          <Field label="Front-office phone">
            <input className={inputCls} value={form.school_phone}
              onChange={e => set('school_phone', e.target.value)} placeholder="+91 40 1234 5678" />
          </Field>
          <Field label="Front-office email">
            <input type="email" className={inputCls} value={form.school_email}
              onChange={e => set('school_email', e.target.value)} placeholder="info@school.edu" />
          </Field>
          <Field label="Website">
            <input className={inputCls} value={form.website}
              onChange={e => set('website', e.target.value)} placeholder="https://school.edu" />
          </Field>
          <Field label="Campus address" span="2">
            <textarea className={inputCls + ' min-h-[72px] resize-y py-2'} value={form.campus_address}
              onChange={e => set('campus_address', e.target.value)} placeholder="Street, area, landmark" />
          </Field>
          <Field label="City">
            <input className={inputCls} value={form.city}
              onChange={e => set('city', e.target.value)} placeholder="Hyderabad" />
          </Field>
          <Field label="PIN code">
            <input className={inputCls} value={form.pin_code}
              onChange={e => set('pin_code', e.target.value.replace(/\D/g, ''))} placeholder="500081" maxLength={6} inputMode="numeric" />
          </Field>
          <Field label="Country">
            <input className={inputCls} value={form.country}
              onChange={e => set('country', e.target.value)} placeholder="India" />
          </Field>
        </div>
      </div>

      {/* ── 07 Identity extras & branding ─────────────────────────────── */}
      <div className="sa-panel p-5">
        <SectionHead num="07">Identity extras &amp; branding</SectionHead>
        <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
          <Field label="School type">
            <select className={selectCls} value={form.school_type} onChange={e => set('school_type', e.target.value)} title="School type">
              <option value="">— Select —</option>
              {[...new Set([...types, form.school_type])].filter(Boolean).map((type) => <option key={type} value={type}>{type}</option>)}
            </select>
          </Field>
          <Field label="Medium of instruction">
            <select className={selectCls} value={form.medium_of_instruction}
              onChange={e => set('medium_of_instruction', e.target.value)} title="Medium of instruction">
              <option value="">— Select —</option>
              {MEDIUM_OF_INSTRUCTION_OPTIONS.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </Field>
          <Field label="Year established">
            <input type="number" className={inputCls} value={form.year_established}
              onChange={e => set('year_established', e.target.value)} placeholder="1998" min={1800} max={2100} />
          </Field>
          <Field label="Board affiliation number">
            <input className={inputCls} value={form.affiliation_number}
              onChange={e => set('affiliation_number', e.target.value)} placeholder="e.g. 1234567" />
          </Field>
          <Field label="Affiliation valid till">
            <input type="date" title="Affiliation valid till" className={inputCls} value={form.affiliation_valid_till}
              onChange={e => set('affiliation_valid_till', e.target.value)} />
          </Field>
          <Field label="Motto / tagline" span="2">
            <input className={inputCls} value={form.motto}
              onChange={e => set('motto', e.target.value)} placeholder="Knowledge is Power" />
          </Field>
          <Field label="Logo (PNG, JPG or WEBP)">
            <div className="flex items-center gap-3">
              {form.logo_url && <AuthImage src={form.logo_url} alt="School logo" className="h-9 max-w-[90px] rounded object-contain" />}
              <input type="file" title="Logo" accept="image/png,image/jpeg,image/webp" className="text-[12px] text-[var(--ink-2)]" onChange={e => void changeLogo(e.target)} />
            </div>
          </Field>
          <Field label="Brand color">
            <div className="flex items-center gap-2">
              <input type="color" value={form.brand_color || '#6d4aff'}
                onChange={e => set('brand_color', e.target.value)}
                className="h-9 w-11 flex-shrink-0 cursor-pointer rounded-lg border border-[var(--bd-2)] bg-[var(--bg-1)]" title="Brand color" />
              <input className={inputCls} value={form.brand_color}
                onChange={e => set('brand_color', e.target.value)} placeholder="#6d4aff" />
            </div>
          </Field>
        </div>
      </div>

      {/* ── Sticky footer ─────────────────────────────────────────────── */}
      <div className="sticky bottom-0 -mx-6 border-t border-[var(--bd)] bg-[var(--bg-1)] px-6 py-4">
        <div className="flex justify-end gap-3">
          <button
            onClick={() => router.back()}
            disabled={saving}
            className="rounded-xl border border-[var(--bd)] px-5 py-2 text-sm font-[550] text-[var(--ink-2)] hover:bg-[var(--bg-3)] disabled:opacity-50 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving || !form.name.trim()}
            className="inline-flex items-center gap-2 rounded-xl bg-[var(--pu)] px-5 py-2 text-sm font-[600] text-white hover:opacity-90 disabled:opacity-50 transition-opacity"
          >
            <Save size={14} />
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>

    </div>
  );
}
