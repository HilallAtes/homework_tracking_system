/* Ders seçici (pano ve karne ekranları). courses: Course[] */
export default function CourseSelect({ courses, value, onChange }) {
  return (
    <select
      className="input sm:!w-72"
      value={value ?? ''}
      onChange={(e) => onChange(Number(e.target.value))}
      aria-label="Ders seçin"
      data-testid="course-select"
    >
      {courses.map((c) => (
        <option key={c.id} value={c.id}>
          {c.code} — {c.name}
        </option>
      ))}
    </select>
  );
}
