import express from 'express';
import { body, validationResult } from 'express-validator';
import { PrismaClient } from '@prisma/client';
import { authenticate } from '../middleware/auth';
import { AppError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';
import { config } from '../config';

// Import OpenAI if enabled
let openai: any;
if (config.openai.enabled) {
  const { OpenAI } = require('openai');
  openai = new OpenAI({
    apiKey: config.openai.apiKey,
  });
}

const router = express.Router();
const prisma = new PrismaClient();

// Get chat sessions for a user
router.get('/sessions', authenticate, async (req, res, next) => {
  try {
    const sessions = await prisma.chatSession.findMany({
      where: {
        user_id: req.user.id,
      },
      orderBy: {
        updated_at: 'desc',
      },
    });

    res.json(sessions);
  } catch (error) {
    logger.error('Error fetching chat sessions:', error);
    next(error);
  }
});

// Create a new chat session
router.post(
  '/sessions',
  authenticate,
  [
    body('title').notEmpty().withMessage('Title is required'),
    body('course_id').optional().isString().withMessage('Course ID must be a string'),
  ],
  async (req, res, next) => {
    try {
      // Validate request
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { title, course_id } = req.body;

      // If course_id is provided, check if it exists and user is enrolled
      if (course_id) {
        const course = await prisma.course.findUnique({
          where: { id: course_id },
        });

        if (!course) {
          return next(new AppError('Course not found', 404));
        }

        // Check if user is enrolled in the course
        if (course.created_by !== req.user.id && req.user.role !== 'ADMIN') {
          const enrollment = await prisma.enrollment.findUnique({
            where: {
              user_id_course_id: {
                user_id: req.user.id,
                course_id,
              },
            },
          });

          if (!enrollment || enrollment.status !== 'ACTIVE') {
            return next(new AppError('Not enrolled in this course', 403));
          }
        }
      }

      // Create chat session
      const session = await prisma.chatSession.create({
        data: {
          user_id: req.user.id,
          title,
          course_id: course_id || null,
        },
      });

      // Create audit log
      await prisma.auditLog.create({
        data: {
          user_id: req.user.id,
          actor: req.user.email,
          action: 'CREATE',
          target: 'CHAT_SESSION',
          meta_json: { sessionId: session.id, courseId: course_id || null },
        },
      });

      res.status(201).json({
        message: 'Chat session created successfully',
        session,
      });
    } catch (error) {
      logger.error('Error creating chat session:', error);
      next(error);
    }
  }
);

// Get chat messages for a session
router.get('/sessions/:id/messages', authenticate, async (req, res, next) => {
  try {
    const { id } = req.params;

    // Check if session exists and belongs to user
    const session = await prisma.chatSession.findUnique({
      where: { id },
    });

    if (!session) {
      return next(new AppError('Chat session not found', 404));
    }

    if (session.user_id !== req.user.id && req.user.role !== 'ADMIN') {
      return next(new AppError('Not authorized to view this chat session', 403));
    }

    // Get messages
    const messages = await prisma.chatMessage.findMany({
      where: {
        session_id: id,
      },
      orderBy: {
        created_at: 'asc',
      },
    });

    res.json(messages);
  } catch (error) {
    logger.error('Error fetching chat messages:', error);
    next(error);
  }
});

// Send a message to the AI tutor
router.post(
  '/sessions/:id/messages',
  authenticate,
  [
    body('content').notEmpty().withMessage('Message content is required'),
  ],
  async (req, res, next) => {
    try {
      // Check if AI tutor is enabled
      if (!config.openai.enabled) {
        return next(new AppError('AI tutor feature is not enabled', 400));
      }

      // Validate request
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const { id } = req.params;
      const { content } = req.body;

      // Check if session exists and belongs to user
      const session = await prisma.chatSession.findUnique({
        where: { id },
        include: {
          course: true,
        },
      });

      if (!session) {
        return next(new AppError('Chat session not found', 404));
      }

      if (session.user_id !== req.user.id && req.user.role !== 'ADMIN') {
        return next(new AppError('Not authorized to use this chat session', 403));
      }

      // Create user message
      const userMessage = await prisma.chatMessage.create({
        data: {
          session_id: id,
          role: 'USER',
          content,
        },
      });

      // Get previous messages for context (limit to last 10 for simplicity)
      const previousMessages = await prisma.chatMessage.findMany({
        where: {
          session_id: id,
        },
        orderBy: {
          created_at: 'desc',
        },
        take: 10,
      });

      // Format messages for OpenAI API
      const formattedMessages = [
        {
          role: 'system',
          content: `You are an AI tutor for the LearnConnect platform. ${session.course ? `You are helping with the course: ${session.course.title}.` : 'You are providing general educational assistance.'} Be helpful, accurate, and concise.`,
        },
        ...previousMessages
          .reverse()
          .map(msg => ({
            role: msg.role.toLowerCase(),
            content: msg.content,
          })),
      ];

      // Call OpenAI API
      const completion = await openai.chat.completions.create({
        model: config.openai.model,
        messages: formattedMessages,
        max_tokens: 500,
      });

      const aiResponse = completion.choices[0].message.content;

      // Create AI message
      const aiMessage = await prisma.chatMessage.create({
        data: {
          session_id: id,
          role: 'ASSISTANT',
          content: aiResponse,
        },
      });

      // Update session's updated_at timestamp
      await prisma.chatSession.update({
        where: { id },
        data: {
          updated_at: new Date(),
        },
      });

      // Create audit log
      await prisma.auditLog.create({
        data: {
          user_id: req.user.id,
          actor: req.user.email,
          action: 'MESSAGE',
          target: 'CHAT_SESSION',
          meta_json: { sessionId: id, messageId: userMessage.id },
        },
      });

      res.json({
        userMessage,
        aiMessage,
      });
    } catch (error) {
      logger.error('Error sending message to AI tutor:', error);
      next(error);
    }
  }
);

// Delete a chat session
router.delete('/sessions/:id', authenticate, async (req, res, next) => {
  try {
    const { id } = req.params;

    // Check if session exists and belongs to user
    const session = await prisma.chatSession.findUnique({
      where: { id },
    });

    if (!session) {
      return next(new AppError('Chat session not found', 404));
    }

    if (session.user_id !== req.user.id && req.user.role !== 'ADMIN') {
      return next(new AppError('Not authorized to delete this chat session', 403));
    }

    // Delete all messages in the session
    await prisma.chatMessage.deleteMany({
      where: {
        session_id: id,
      },
    });

    // Delete the session
    await prisma.chatSession.delete({
      where: { id },
    });

    // Create audit log
    await prisma.auditLog.create({
      data: {
        user_id: req.user.id,
        actor: req.user.email,
        action: 'DELETE',
        target: 'CHAT_SESSION',
        meta_json: { sessionId: id },
      },
    });

    res.json({
      message: 'Chat session deleted successfully',
    });
  } catch (error) {
    logger.error('Error deleting chat session:', error);
    next(error);
  }
});

export default router;