import express from 'express';
import { body, validationResult } from 'express-validator';
import { PrismaClient } from '@prisma/client';
import { authenticate, authorize } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = express.Router();
const prisma = new PrismaClient();

// Get quizzes for a course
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

    // Check if user is enrolled in the course or is the creator/admin
    if (course.created_by !== req.user.id && req.user.role !== 'ADMIN') {
      const enrollment = await prisma.enrollment.findUnique({
        where: {
          user_id_course_id: {
            user_id: req.user.id,
            course_id: courseId,
          },
        },
      });

      if (!enrollment || enrollment.status !== 'ACTIVE') {
        return next(new AppError('Not enrolled in this course', 403));
      }
    }

    // Get quizzes for the course
    const quizzes = await prisma.quiz.findMany({
      where: {
        course_id: courseId,
      },
      select: {
        id: true,
        title: true,
        passing_score: true,
        _count: {
          select: {
            questions: true,
          },
        },
      },
    });

    // Get user's attempts for each quiz
    const quizzesWithAttempts = await Promise.all(
      quizzes.map(async (quiz) => {
        const attempts = await prisma.attempt.findMany({
          where: {
            quiz_id: quiz.id,
            user_id: req.user.id,
          },
          orderBy: {
            submitted_at: 'desc',
          },
          take: 1, // Get only the latest attempt
        });

        return {
          ...quiz,
          latest_attempt: attempts.length > 0 ? attempts[0] : null,
          passed: attempts.length > 0 ? attempts[0].score >= quiz.passing_score : false,
        };
      })
    );

    res.json(quizzesWithAttempts);
  } catch (error) {
    logger.error('Error fetching quizzes:', error);
    next(error);
  }
});

// Get quiz details
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    const { id } = req.params;

    // Get quiz with questions
    const quiz = await prisma.quiz.findUnique({
      where: { id },
      include: {
        questions: {
          select: {
            id: true,
            type: true,
            prompt: true,
            options_json: true,
            // Don't include answer_key for security
          },
          orderBy: {
            id: 'asc',
          },
        },
      },
    });

    if (!quiz) {
      return next(new AppError('Quiz not found', 404));
    }

    // Check if user is enrolled in the course or is the creator/admin
    const course = await prisma.course.findUnique({
      where: { id: quiz.course_id },
    });

    if (!course) {
      return next(new AppError('Course not found', 404));
    }

    if (course.created_by !== req.user.id && req.user.role !== 'ADMIN') {
      const enrollment = await prisma.enrollment.findUnique({
        where: {
          user_id_course_id: {
            user_id: req.user.id,
            course_id: quiz.course_id,
          },
        },
      });

      if (!enrollment || enrollment.status !== 'ACTIVE') {
        return next(new AppError('Not enrolled in this course', 403));
      }
    }

    // Get user's previous attempts
    const attempts = await prisma.attempt.findMany({
      where: {
        quiz_id: id,
        user_id: req.user.id,
      },
      orderBy: {
        submitted_at: 'desc',
      },
      take: 3, // Get only the latest 3 attempts
    });

    // Format questions to ensure options_json is parsed
    const formattedQuestions = quiz.questions.map(question => ({
      ...question,
      options: JSON.parse(question.options_json),
    }));

    res.json({
      ...quiz,
      questions: formattedQuestions,
      attempts,
      passed: attempts.length > 0 ? attempts[0].score >= quiz.passing_score : false,
    });
  } catch (error) {
    logger.error('Error fetching quiz details:', error);
    next(error);
  }
});

// Create quiz (teacher/admin only)
router.post(
  '/',
  authenticate,
  authorize('TEACHER', 'ADMIN'),
  [
    body('course_id').notEmpty().withMessage('Course ID is required'),
    body('title').notEmpty().withMessage('Title is required'),
    body('passing_score').isInt({ min: 0, max: 100 }).withMessage('Passing score must be between 0 and 100'),
    body('questions').isArray({ min: 1 }).withMessage('At least one question is required'),
    body('questions.*.type').isIn(['MULTIPLE_CHOICE', 'TRUE_FALSE', 'FILL_BLANK']).withMessage('Invalid question type'),
    body('questions.*.prompt').notEmpty().withMessage('Question prompt is required'),
    body('questions.*.options').isArray().withMessage('Options must be an array'),
    body('questions.*.answer_key').notEmpty().withMessage('Answer key is required'),
  ],
  async (req, res, next) => {
    try {
      // Validate request
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { course_id, title, passing_score, questions } = req.body;

      // Check if course exists
      const course = await prisma.course.findUnique({
        where: { id: course_id },
      });

      if (!course) {
        return next(new AppError('Course not found', 404));
      }

      // Check if user is authorized to create quiz for this course
      if (course.created_by !== req.user.id && req.user.role !== 'ADMIN') {
        return next(new AppError('Not authorized to create quiz for this course', 403));
      }

      // Create quiz
      const quiz = await prisma.quiz.create({
        data: {
          course_id,
          title,
          passing_score,
        },
      });

      // Create questions
      const createdQuestions = await Promise.all(
        questions.map(async (question) => {
          return prisma.question.create({
            data: {
              quiz_id: quiz.id,
              type: question.type,
              prompt: question.prompt,
              options_json: JSON.stringify(question.options),
              answer_key: question.answer_key,
            },
          });
        })
      );

      // Create audit log
      await prisma.auditLog.create({
        data: {
          user_id: req.user.id,
          actor: req.user.email,
          action: 'CREATE',
          target: 'QUIZ',
          meta_json: { quizId: quiz.id, courseId: course_id },
        },
      });

      res.status(201).json({
        message: 'Quiz created successfully',
        quiz: {
          ...quiz,
          questions: createdQuestions.map(q => ({
            ...q,
            options: JSON.parse(q.options_json),
          })),
        },
      });
    } catch (error) {
      logger.error('Error creating quiz:', error);
      next(error);
    }
  }
);

// Submit quiz attempt
router.post(
  '/:id/attempts',
  authenticate,
  [
    body('answers').isArray().withMessage('Answers must be an array'),
    body('answers.*.question_id').notEmpty().withMessage('Question ID is required'),
    body('answers.*.answer').notEmpty().withMessage('Answer is required'),
  ],
  async (req, res, next) => {
    try {
      // Validate request
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { id } = req.params;
      const { answers } = req.body;

      // Check if quiz exists
      const quiz = await prisma.quiz.findUnique({
        where: { id },
        include: {
          questions: true,
        },
      });

      if (!quiz) {
        return next(new AppError('Quiz not found', 404));
      }

      // Check if user is enrolled in the course
      const enrollment = await prisma.enrollment.findUnique({
        where: {
          user_id_course_id: {
            user_id: req.user.id,
            course_id: quiz.course_id,
          },
        },
      });

      if (!enrollment || enrollment.status !== 'ACTIVE') {
        return next(new AppError('Not enrolled in this course', 403));
      }

      // Create a map of question ID to answer key
      const questionMap = quiz.questions.reduce((map, question) => {
        map[question.id] = question;
        return map;
      }, {});

      // Calculate score
      let correctAnswers = 0;
      const detailedResults = answers.map(answer => {
        const question = questionMap[answer.question_id];
        
        if (!question) {
          return {
            question_id: answer.question_id,
            correct: false,
            message: 'Question not found',
          };
        }

        const isCorrect = answer.answer === question.answer_key;
        
        if (isCorrect) {
          correctAnswers++;
        }

        return {
          question_id: answer.question_id,
          correct: isCorrect,
          // Don't include correct answer for security
        };
      });

      const totalQuestions = quiz.questions.length;
      const score = Math.round((correctAnswers / totalQuestions) * 100);
      const passed = score >= quiz.passing_score;

      // Create attempt record
      const attempt = await prisma.attempt.create({
        data: {
          quiz_id: id,
          user_id: req.user.id,
          score,
          started_at: new Date(), // Ideally this would be sent from client
          submitted_at: new Date(),
          detail_json: JSON.stringify({
            answers,
            results: detailedResults,
            passed,
          }),
        },
      });

      // Create audit log
      await prisma.auditLog.create({
        data: {
          user_id: req.user.id,
          actor: req.user.email,
          action: 'SUBMIT',
          target: 'QUIZ_ATTEMPT',
          meta_json: { quizId: id, attemptId: attempt.id, score, passed },
        },
      });

      res.status(201).json({
        message: 'Quiz attempt submitted successfully',
        attempt: {
          ...attempt,
          detail: {
            results: detailedResults,
            passed,
            total_questions: totalQuestions,
            correct_answers: correctAnswers,
          },
        },
      });
    } catch (error) {
      logger.error('Error submitting quiz attempt:', error);
      next(error);
    }
  }
);

// Get attempt details
router.get('/attempts/:id', authenticate, async (req, res, next) => {
  try {
    const { id } = req.params;

    // Get attempt
    const attempt = await prisma.attempt.findUnique({
      where: { id },
      include: {
        quiz: true,
      },
    });

    if (!attempt) {
      return next(new AppError('Attempt not found', 404));
    }

    // Check if attempt belongs to user or user is admin
    if (attempt.user_id !== req.user.id && req.user.role !== 'ADMIN') {
      return next(new AppError('Not authorized to view this attempt', 403));
    }

    // Parse detail_json
    const detail = JSON.parse(attempt.detail_json);

    res.json({
      ...attempt,
      detail,
    });
  } catch (error) {
    logger.error('Error fetching attempt details:', error);
    next(error);
  }
});

export default router;