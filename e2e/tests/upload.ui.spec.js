// Arayüz senaryoları (#31): docs/is-bolumu.pdf §3.5'teki 1, 3 ve 6'nın ekran tarafı.
// Seçiciler web/'deki data-testid etiketleri; değişirse bu dosya kırılır (docs/frontend.md).
// Ders ve ödev API'den hazırlanır, öğrenci arayüzden giriş yapıp yükler.
const { test, expect } = require('@playwright/test');
const {
  ACCOUNTS, PASSWORD, PDF, EXE, login, createCourse, createPublishedAssignment, serverNow,
} = require('./helpers');

let instructor;
let studentB;

test.beforeAll(async ({ request }) => {
  instructor = await login(request, 'instructor');
  studentB = await login(request, 'studentB');
});

async function uiLogin(page, who) {
  await page.goto('/login');
  await page.getByTestId('login-email').fill(ACCOUNTS[who]);
  await page.getByTestId('login-password').fill(PASSWORD);
  await page.getByTestId('login-submit').click();
  await expect(page).not.toHaveURL(/\/login/);
}

async function openAssignment(page, assignmentId) {
  await page.goto(`/assignments/${assignmentId}`);
  await expect(page.getByTestId('assignment-detail')).toBeVisible();
}

const pickFile = (page, name, buffer, mimeType = 'application/pdf') =>
  page.getByTestId('upload-input').setInputFiles({ name, mimeType, buffer });

test('1 (arayüz) — öğrenci geçerli PDF yükler, başarı mesajı görür', async ({ page, request }) => {
  const course = await createCourse(request, instructor.headers, [studentB]);
  const assignment = await createPublishedAssignment(request, instructor.headers, course.id);

  await uiLogin(page, 'studentB');
  await openAssignment(page, assignment.id);
  await expect(page.getByTestId('countdown')).toBeVisible();

  await pickFile(page, 'odev1.pdf', PDF);
  await expect(page.getByTestId('upload-file-name')).toHaveText('odev1.pdf');
  await page.getByTestId('upload-submit').click();
  await expect(page.getByTestId('upload-success')).toBeVisible();

  const history = await request.get(`/api/assignments/${assignment.id}/my-submissions`, { headers: studentB.headers });
  expect((await history.json()).items).toHaveLength(1);
});

test('3 (arayüz) — uzantısı .pdf yapılmış .exe: sunucu 415 verir, anlaşılır mesaj görünür', async ({ page, request }) => {
  const course = await createCourse(request, instructor.headers, [studentB]);
  const assignment = await createPublishedAssignment(request, instructor.headers, course.id);

  await uiLogin(page, 'studentB');
  await openAssignment(page, assignment.id);
  await pickFile(page, 'odev.pdf', EXE);
  await page.getByTestId('upload-submit').click();
  await expect(page.getByTestId('upload-error')).toContainText('415');
  await expect(page.getByTestId('upload-success')).toHaveCount(0);
});

test('6 (arayüz) — süresi dolan ödevde yükleme alanı kapanır', async ({ page, request }) => {
  const course = await createCourse(request, instructor.headers, [studentB]);
  const now = await serverNow(request, instructor.headers);
  const dueAt = new Date(now.getTime() + 5000);
  const assignment = await createPublishedAssignment(request, instructor.headers, course.id, { dueAt });

  await uiLogin(page, 'studentB');
  await openAssignment(page, assignment.id);
  // Süre dolmadan alan açık
  await expect(page.getByTestId('upload-dropzone')).toHaveAttribute('aria-disabled', 'false');

  // Geri sayım sunucu saatine göre biter; alan kilitlenir, düğme ve dosya seçici kapanır
  await expect(page.getByTestId('countdown-expired')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('upload-dropzone')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('upload-dropzone')).toContainText('Teslim Süresi Doldu');
  await expect(page.getByTestId('upload-input')).toBeDisabled();
  await expect(page.getByTestId('upload-submit')).toBeDisabled();
});
