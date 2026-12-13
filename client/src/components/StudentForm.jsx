import { useState } from 'react';
import { Camera, Trash2 } from 'lucide-react';
import { Avatar, Button, Field, Input, Select } from './ui';
import { GENDERS, money } from '../lib/format';
import { resizeImage } from '../lib/image';

const FACULTY_SUGGESTIONS = ['Science & Technology', 'Business & Economics', 'Medicine & Health Sciences', 'Education', 'Arts & Social Sciences', 'Law', 'Agriculture'];

export const emptyStudent = {
  full_name: '', student_number: '', phone: '', email: '', gender: '', faculty: '', program: '', year_of_study: '1',
  registration_date: '', meal_plan_id: '', photo_data: null, emergency_name: '', emergency_phone: '',
};

/**
 * mode: 'register' (student self-registration), 'create' (admin), 'edit' (admin).
 * Renders fields only; the parent owns submit so it can add passwords, reasons, etc.
 */
export default function StudentForm({ value, onChange, errors = {}, mealPlans = [], faculties = [], mode = 'create' }) {
  const [photoErr, setPhotoErr] = useState('');
  const set = (k) => (e) => onChange({ ...value, [k]: e.target.value });
  const facultyList = Array.from(new Set([...faculties, ...FACULTY_SUGGESTIONS]));
  const studyYears = mode === 'register' ? [1, 2, 3, 4] : [1, 2, 3, 4, 5, 6, 7];

  const pickPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoErr('');
    try { onChange({ ...value, photo_data: await resizeImage(file) }); } catch (err) { setPhotoErr(err.message); }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Avatar name={value.full_name || '?'} photo={value.photo_data} size={72} />
        <div>
          <p className="text-sm font-semibold text-navy-800">Profile photo</p>
          <p className="text-sm text-slate-500">Shown to cafeteria staff when the QR code is scanned.</p>
          <div className="mt-2 flex gap-2">
            <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-navy-800 hover:bg-slate-50">
              <Camera className="h-4 w-4" />{value.photo_data ? 'Change' : 'Upload'}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={pickPhoto} />
            </label>
            {value.photo_data && <Button size="sm" variant="ghost" icon={Trash2} onClick={() => onChange({ ...value, photo_data: null })}>Remove</Button>}
          </div>
          {(photoErr || errors.photo_data) && <p className="mt-1 text-sm text-bad-600">{photoErr || errors.photo_data}</p>}
        </div>
      </div>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-[15px] font-semibold text-navy-900">Personal details</legend>
        <Field label="Full name" required error={errors.full_name}><Input name="full_name" value={value.full_name} onChange={set('full_name')} autoComplete="name" /></Field>
        <Field label="Student ID" required error={errors.student_number} hint="As printed on the student card, e.g. 2025CS001">
          <Input name="student_number" value={value.student_number} onChange={set('student_number')} className="uppercase" />
        </Field>
        <Field label="Email" required error={errors.email}><Input name="email" type="email" value={value.email} onChange={set('email')} autoComplete="email" /></Field>
        <Field label="Phone" required error={errors.phone} hint="e.g. +250 788 123 456"><Input name="phone" type="tel" value={value.phone} onChange={set('phone')} autoComplete="tel" /></Field>
        <Field label="Gender" required error={errors.gender}>
          <Select name="gender" value={value.gender} onChange={set('gender')}>
            <option value="">Choose…</option>
            {Object.entries(GENDERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
        </Field>
        {mode !== 'register' && (
          <Field label="Registration date" error={errors.registration_date} hint={mode === 'create' ? 'Leave empty for today' : undefined}>
            <Input name="registration_date" type="date" value={value.registration_date || ''} onChange={set('registration_date')} />
          </Field>
        )}
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-[15px] font-semibold text-navy-900">Studies</legend>
        <Field label="Faculty / department" required error={errors.faculty}>
          <Input name="faculty" list="faculty-list" value={value.faculty} onChange={set('faculty')} />
          <datalist id="faculty-list">{facultyList.map((f) => <option key={f} value={f} />)}</datalist>
        </Field>
        <Field label="Program / course" required error={errors.program}><Input name="program" value={value.program} onChange={set('program')} placeholder="e.g. BSc Computer Science" /></Field>
        <Field label="Year of study" required error={errors.year_of_study}>
          <Select name="year_of_study" value={value.year_of_study} onChange={set('year_of_study')}>
            {studyYears.map((y) => <option key={y} value={y}>Year {y}</option>)}
          </Select>
        </Field>
        <Field label="Monthly meal plan" required error={errors.meal_plan_id}>
          <Select name="meal_plan_id" value={value.meal_plan_id} onChange={set('meal_plan_id')}>
            <option value="">Choose a plan…</option>
            {mealPlans.map((p) => <option key={p.id} value={p.id}>{p.name} · {money(p.monthly_fee)}/month</option>)}
          </Select>
        </Field>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-[15px] font-semibold text-navy-900">Emergency contact <span className="font-normal text-slate-500">(optional)</span></legend>
        <Field label="Contact name" error={errors.emergency_name}><Input name="emergency_name" value={value.emergency_name || ''} onChange={set('emergency_name')} /></Field>
        <Field label="Contact phone" error={errors.emergency_phone}><Input name="emergency_phone" type="tel" value={value.emergency_phone || ''} onChange={set('emergency_phone')} /></Field>
      </fieldset>
    </div>
  );
}

/** Convert form state into an API payload (numbers, trimmed empties). */
export function studentPayload(v, { includeDate = true } = {}) {
  const out = {
    full_name: v.full_name, student_number: v.student_number, phone: v.phone, email: v.email, gender: v.gender,
    faculty: v.faculty, program: v.program, year_of_study: Number(v.year_of_study), meal_plan_id: v.meal_plan_id ? Number(v.meal_plan_id) : undefined,
    photo_data: v.photo_data || null, emergency_name: v.emergency_name || '', emergency_phone: v.emergency_phone || '',
  };
  if (includeDate && v.registration_date) out.registration_date = v.registration_date;
  return out;
}
