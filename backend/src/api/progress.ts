import express from 'express';
import { body, validationResult } from 'express-validator';
import { PrismaClient } from '@prisma/client';
import { authenticate } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = express.Router();
const prisma = new PrismaClient();

// Update progress for a lesson
router.post(
  '/',
  authenticate,
  [
    body('lesson_id').notEmpty().withMessage('Lesson ID is required'),
    body('watched_sec').isInt({ min: 0 }).withMessage('Watched seconds must be a positive integer'),
    body('completed').isBoolean().withMessage('Completed must be a boolean'),
  ],
  async (req, res, next) => {
    try {
      // Validate request
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { lesson_id, watched_sec, completed } = req.body;

      // Check if lesson exists
      const lesson = await prisma.lesson.findUnique({
        where: { id: lesson_id },
        include: {
          course: true,
        },
      });

      if (!lesson) {
        return next(new AppError('Lesson not found', 404));
      }

      // Check if user is enrolled in the course
      const enrollment = await prisma.enrollment.findUnique({
        where: {
          user_id_course_id: {
            user_id: req.user.id,
            course_id: lesson.course_id,
          },
        },
      });

      if (!enrollment) {
        return next(new AppError('Not enrolled in this course', 403));
      }

      // Check if enrollment is active
      if (enrollment.status !== 'ACTIVE') {
        return next(new AppError('Enrollment is not active', 403));
      }

      // Check if enrollment has expired
      if (enrollment.access_expires_at && new Date(enrollment.access_expires_at) < new Date()) {
        return next(new AppError('Enrollment has expired', 403));
      }

      // Check if progress record exists
      const existingProgress = await prisma.progress.findUnique({
        where: {
          user_id_lesson_id: {
            user_id: req.user.id,
            lesson_id,
          },
        },
      });

      let progress;

      if (existingProgress) {
        // Update existing progress
        progress = await prisma.progress.update({
          where: {
            user_id_lesson_id: {
              user_id: req.user.id,
              lesson_id,
            },
          },
          data: {
            watched_sec: Math.max(existingProgress.watched_sec, watched_sec), // Only update if new value is higher
            completed: completed || existingProgress.completed, // Once completed, stays completed
          },
        });
      } else {
        // Create new progress record
        progress = await prisma.progress.create({
          data: {
            user_id: req.user.id,
            lesson_id,
            watched_sec,
            completed,
          },
        });
      }

      // If lesson is completed, check if all lessons in the course are completed
      if (completed) {
        const totalLessons = await prisma.lesson.count({
          where: {
            course_id: lesson.course_id,
          },
        });

        const completedLessons = await prisma.progress.count({
          where: {
            user_id: req.user.id,
            lesson: {
              course_id: lesson.course_id,
            },
            completed: true,
          },
        });

        // If all lessons are completed, issue a certificate
        if (completedLessons === totalLessons) {
          // Check if certificate already exists
          const existingCertificate = await prisma.certificate.findFirst({
            where: {
              user_id: req.user.id,
              course_id: lesson.course_id,
            },
          });

          if (!existingCertificate) {
            // Generate a unique certificate code
            const certCode = `CERT-${lesson.course_id.substring(0, 8)}-${req.user.id.substring(0, 8)}-${Date.now().toString(36)}`;

            // Create certificate
            await prisma.certificate.create({
              data: {
                user_id: req.user.id,
                course_id: lesson.course_id,
                cert_code: certCode,
                issued_at: new Date(),
              },
            });

            // Create audit log for certificate issuance
            await prisma.auditLog.create({
              data: {
                user_id: req.user.id,
                actor: req.user.email,
                action: 'ISSUE',
                target: 'CERTIFICATE',
                meta_json: { courseId: lesson.course_id, certCode },
              },
            });
          }
        }
      }

      // Create audit log for progress update
      await prisma.auditLog.create({
        data: {
          user_id: req.user.id,
          actor: req.user.email,
          action: 'UPDATE',
          target: 'PROGRESS',
          meta_json: { lessonId: lesson_id, completed },
        },
      });

      res.json({
        message: 'Progress updated successfully',
        progress,
      });
    } catch (error) {
      logger.error('Error updating progress:', error);
      next(error);
    }
  }
);

// Get progress for a course
router.get('/course/:courseId', authenticate, async (req, res, next) => {
  try {
    const { courseId } = req.params;

    // Check if course exists
    const course = await prisma.course.findUnique({
      where: { id: courseId },
    });

    if (!course) {
      return next(new AppError('Course not found', 404));
    }

    // Check if user is enrolled in the course
    const enrollment = await prisma.enrollment.findUnique({
      where: {
        user_id_course_id: {
          user_id: req.user.id,
          course_id: courseId,
        },
      },
    });

    if (!enrollment) {
      return next(new AppError('Not enrolled in this course', 403));
    }

    // Get all lessons for the course
    const lessons = await prisma.lesson.findMany({
      where: {
        course_id: courseId,
      },
      orderBy: {
        order_index: 'asc',
      },
    });

    // Get progress for each lesson
    const progressRecords = await prisma.progress.findMany({
      where: {
        user_id: req.user.id,
        lesson: {
          course_id: courseId,
        },
      },
    });

    // Create a map of lesson ID to progress
    const progressMap = progressRecords.reduce((map, progress) => {
      map[progress.lesson_id] = progress;
      return map;
    }, {});

    // Combine lessons with progress data
    const lessonsWithProgress = lessons.map((lesson) => {
      const progress = progressMap[lesson.id] || {
        watched_sec: 0,
        completed: false,
      };

      return {
        ...lesson,
        progress: {
          watched_sec: progress.watched_sec,
          completed: progress.completed,
          percentage: lesson.duration_sec > 0 
            ? Math.min(100, Math.round((progress.watched_sec / lesson.duration_sec) * 100)) 
            : 0,
        },
      };
    });

    // Calculate overall course progress
    const totalLessons = lessons.length;
    const completedLessons = progressRecords.filter(p => p.completed).length;
    const overallPercentage = totalLessons > 0 
      ? Math.round((completedLessons / totalLessons) * 100) 
      : 0;

    // Check if certificate exists
    const certificate = await prisma.certificate.findFirst({
      where: {
        user_id: req.user.id,
        course_id: courseId,
      },
    });

    res.json({
      courseId,
      lessons: lessonsWithProgress,
      progress: {
        completed: completedLessons,
        total: totalLessons,
        percentage: overallPercentage,
      },
      certificate: certificate || null,
    });
  } catch (error) {
    logger.error('Error fetching course progress:', error);
    next(error);
  }
});

export default router;