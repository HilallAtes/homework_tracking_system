const {
  authenticate,
  requireRole,
  requireCourseInstructor,
  requireEnrollment,
  formatUser,
  signToken,
} = require('./auth');
const validate = require('./validate');
const errorHandler = require('./errorHandler');

module.exports = {
  authenticate,
  requireRole,
  requireCourseInstructor,
  requireEnrollment,
  validate,
  errorHandler,
  formatUser,
  signToken,
};
