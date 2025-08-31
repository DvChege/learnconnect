# LearnConnect

A full-stack platform for affordable, inclusive learning focused on SDG 4: Quality Education.

## Overview

LearnConnect is designed to provide affordable access to courses with multiple payment options (pay-per-course, subscription, or micro-payments). The platform is inclusive for both Kenyan and global users, supporting M-Pesa, Stripe, and PayPal payment methods. It includes features for tracking learning outcomes, teacher dashboards, and an optional AI tutor for concept explanations and Q&A.

## Key Features

- User authentication and authorization
- Course creation and management
- Enrollment and progress tracking
- Multiple payment options (M-Pesa, Stripe)
- AI-powered tutoring system
- Analytics for teachers and administrators

## Tech Stack

### Frontend
- Next.js (React + TypeScript)
- Progressive Web App (PWA) support

### Backend
- Node.js with Express
- GraphQL/REST API

### Database
- PostgreSQL for persistent data
- Redis for session management, caching, and queues

### Storage
- Object Storage (S3-compatible) for videos and documents

### Messaging
- Message Queue for asynchronous processing

### External Services
- Payment Providers: M-Pesa Daraja, Stripe
- AI Provider: OpenAI or local model API

## Getting Started

### Prerequisites

- Node.js (v16 or higher)
- npm or yarn
- PostgreSQL
- Redis (optional, for caching)
- Docker and Docker Compose (for containerized deployment)

### Local Development Setup

1. Clone the repository
   ```bash
   git clone https://github.com/yourusername/learnconnect.git
   cd learnconnect
   ```

2. Install dependencies
   ```bash
   # Backend
   cd backend
   npm install
   
   # Frontend
   cd ../frontend
   npm install
   ```

3. Set up environment variables
   ```bash
   # Backend
   cd backend
   cp .env.example .env
   # Edit .env with your configuration
   ```

4. Set up the database
   ```bash
   cd backend
   npx prisma migrate dev
   npx prisma db seed
   ```

5. Start the development servers
   ```bash
   # Backend
   cd backend
   npm run dev
   
   # Frontend
   cd ../frontend
   npm run dev
   ```

6. Access the application
   - Frontend: http://localhost:3000
   - Backend API: http://localhost:4000

### Docker Deployment

1. Build and start the containers
   ```bash
   docker-compose up -d
   ```

2. Run database migrations
   ```bash
   docker-compose exec backend npx prisma migrate deploy
   ```

3. Access the application
   - Frontend: http://localhost:3000
   - Backend API: http://localhost:4000
   - pgAdmin: http://localhost:5050

## Project Structure

```
/
├── frontend/               # Next.js frontend application
│   ├── public/             # Static assets
│   ├── src/                # Source code
│   │   ├── components/     # React components
│   │   ├── pages/          # Next.js pages
│   │   ├── styles/         # CSS/SCSS styles
│   │   ├── lib/            # Utility functions
│   │   └── context/        # React context providers
│   └── package.json        # Frontend dependencies
│
├── backend/                # Node.js/Express backend
│   ├── src/                # Source code
│   │   ├── api/            # API routes
│   │   ├── config/         # Configuration files
│   │   ├── controllers/    # Request handlers
│   │   ├── models/         # Database models
│   │   ├── services/       # Business logic
│   │   ├── utils/          # Utility functions
│   │   └── app.js          # Express application
│   └── package.json        # Backend dependencies
│
└── package.json            # Root package.json for scripts
```

## Non-Functional Requirements

- Availability: ≥ 99.5%
- Performance: P95 page load < 2.5s on 3G
- Data Privacy: PII protection & PCI-DSS alignment for payment handling
- Auditability: For payments & assessments

## License

MIT