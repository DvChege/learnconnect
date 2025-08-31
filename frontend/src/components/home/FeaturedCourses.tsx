import React from 'react';
import CourseCard from '@/components/courses/CourseCard';

type Course = {
  id: string;
  title: string;
  description: string;
  price_cents: number;
  currency: string;
  image_url?: string;
  instructor: {
    name: string;
  };
};

type FeaturedCoursesProps = {
  courses: Course[];
};

const FeaturedCourses: React.FC<FeaturedCoursesProps> = ({ courses }) => {
  // If no courses are available yet, show placeholders
  const placeholderCourses = [
    {
      id: '1',
      title: 'Introduction to Web Development',
      description: 'Learn the fundamentals of HTML, CSS, and JavaScript to build modern websites.',
      price_cents: 1999,
      currency: 'USD',
      instructor: { name: 'John Doe' },
    },
    {
      id: '2',
      title: 'Data Science Fundamentals',
      description: 'Master the basics of data analysis, visualization, and machine learning.',
      price_cents: 2499,
      currency: 'USD',
      instructor: { name: 'Jane Smith' },
    },
    {
      id: '3',
      title: 'Mobile App Development with React Native',
      description: 'Build cross-platform mobile apps using React Native and JavaScript.',
      price_cents: 2999,
      currency: 'USD',
      instructor: { name: 'David Wilson' },
    },
  ];

  const displayCourses = courses.length > 0 ? courses : placeholderCourses;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
      {displayCourses.map((course) => (
        <CourseCard key={course.id} course={course} />
      ))}
    </div>
  );
};

export default FeaturedCourses;