const express = require('express');
const { pool } = require('./db');
const authRoutes = require('./routes/auth');
const timeRoutes = require('./routes/time');
const adminRoutes = require('./routes/admin');
const courseRoutes = require('./routes/courses');
const courseInsightRoutes = require('./routes/courseInsights');
const submissionRoutes = require('./routes/submissions');
const gradeRoutes = require('./routes/grades');
const assignmentRoutes = require('./routes/assignments');
const rubricRoutes = require('./routes/rubrics');
const quizRoutes = require('./routes/quizzes');
const analyticsRoutes = require('./routes/analytics');
const groupRoutes = require('./routes/groups');
const privateCommentRoutes = require('./routes/privateComments');
const { assignmentPeerReviewRouter, peerReviewsRouter } = require('./routes/peerReviews');
const calendarRoutes = require('./routes/calendar');
const notificationRoutes = require('./notifications/routes');
const { courseAnnouncementsRouter, announcementsRouter } = require('./routes/announcements');
const { courseMaterialsRouter, topicsRouter, materialsRouter } = require('./routes/materials');
const { courseAttendanceRouter, attendanceRouter } = require('./routes/attendance');
const { courseBadgesRouter, badgesRouter } = require('./routes/badges');
const errorHandler = require('./middleware/errorHandler');
const { filesRouter, assignmentFilesRouter } = require('./files/routes');
const { createSubmissionRouter } = require('./files/submissions');

const app = express();
app.use(express.json());

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', db: 'ok' });
  } catch {
    res.status(503).json({ status: 'error', db: 'unreachable' });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/time', timeRoutes);
app.use('/api/files', filesRouter);
app.use('/api/assignments', assignmentFilesRouter);
app.use('/api/assignments', createSubmissionRouter());
app.use('/api/assignments', assignmentRoutes);
app.use('/api/assignments', rubricRoutes);
app.use('/api/assignments', quizRoutes);
app.use('/api/assignments', analyticsRoutes);
app.use('/api/assignments', groupRoutes);
app.use('/api/assignments', privateCommentRoutes);
app.use('/api/assignments', assignmentPeerReviewRouter);
app.use('/api/admin', adminRoutes);
app.use('/api/courses', courseRoutes);
app.use('/api/courses', courseInsightRoutes);
app.use('/api/courses', courseAnnouncementsRouter);
app.use('/api/announcements', announcementsRouter);
app.use('/api/courses', courseMaterialsRouter);
app.use('/api/topics', topicsRouter);
app.use('/api/materials', materialsRouter);
app.use('/api/courses', courseAttendanceRouter);
app.use('/api/attendance', attendanceRouter);
app.use('/api/courses', courseBadgesRouter);
app.use('/api/badges', badgesRouter);
app.use('/api/submissions', submissionRoutes);
app.use('/api/peer-reviews', peerReviewsRouter);
app.use('/api/grades', gradeRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/calendar', calendarRoutes);

app.use(errorHandler);

module.exports = app;

