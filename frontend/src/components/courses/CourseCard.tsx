import React from 'react';
import Link from 'next/link';
import Image from 'next/image';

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

type CourseCardProps = {
  course: Course;
};

const CourseCard: React.FC<CourseCardProps> = ({ course }) => {
  // Format price based on currency
  const formatPrice = (price_cents: number, currency: string) => {
    const amount = price_cents / 100;
    
    switch (currency) {
      case 'USD':
        return `$${amount.toFixed(2)}`;
      case 'KES':
        return `KSh ${amount.toFixed(2)}`;
      default:
        return `${amount.toFixed(2)} ${currency}`;
    }
  };

  return (
    <div className="card h-full flex flex-col">
      <div className="relative h-48 w-full bg-gray-200">
        {course.image_url ? (
          <Image 
            src={course.image_url} 
            alt={course.title}
            fill
            className="object-cover"
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center bg-blue-100 text-blue-500">
            <span className="text-4xl">📚</span>
          </div>
        )}
      </div>
      
      <div className="p-4 flex-grow flex flex-col">
        <h3 className="text-xl font-semibold mb-2">{course.title}</h3>
        <p className="text-gray-600 mb-4 flex-grow">
          {course.description.length > 100
            ? `${course.description.substring(0, 100)}...`
            : course.description}
        </p>
        
        <div className="flex items-center text-sm text-gray-500 mb-4">
          <span className="mr-2">Instructor:</span>
          <span className="font-medium">{course.instructor.name}</span>
        </div>
        
        <div className="flex items-center justify-between mt-auto">
          <span className="text-lg font-bold text-blue-600">
            {formatPrice(course.price_cents, course.currency)}
          </span>
          
          <Link 
            href={`/courses/${course.id}`}
            className="btn-primary py-1 px-3 text-sm"
          >
            View Course
          </Link>
        </div>
      </div>
    </div>
  );
};

export default CourseCard;