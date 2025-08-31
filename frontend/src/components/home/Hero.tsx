import Link from 'next/link';
import Image from 'next/image';
import { useAuth } from '@/context/AuthContext';

const Hero = () => {
  const { user } = useAuth();

  return (
    <div className="bg-gradient-to-r from-blue-500 to-indigo-600 text-white">
      <div className="container mx-auto px-4 py-16 md:py-24">
        <div className="flex flex-col md:flex-row items-center justify-between">
          <div className="md:w-1/2 mb-8 md:mb-0">
            <h1 className="text-4xl md:text-5xl font-bold mb-4">
              Quality Education for Everyone, Everywhere
            </h1>
            <p className="text-xl mb-8 text-blue-100">
              LearnConnect provides affordable, inclusive learning opportunities with flexible payment options and AI-powered tutoring support.
            </p>
            <div className="flex flex-col sm:flex-row space-y-4 sm:space-y-0 sm:space-x-4">
              {!user ? (
                <>
                  <Link href="/auth/register" className="btn-primary bg-white text-blue-600 hover:bg-blue-50">
                    Get Started
                  </Link>
                  <Link href="/courses" className="btn-outline border-white text-white hover:bg-blue-700">
                    Browse Courses
                  </Link>
                </>
              ) : (
                <>
                  <Link href="/dashboard" className="btn-primary bg-white text-blue-600 hover:bg-blue-50">
                    My Dashboard
                  </Link>
                  <Link href="/courses" className="btn-outline border-white text-white hover:bg-blue-700">
                    Browse Courses
                  </Link>
                </>
              )}
            </div>
          </div>
          <div className="md:w-1/2 relative">
            <div className="relative h-64 md:h-96 w-full">
              {/* Placeholder for hero image */}
              <div className="absolute inset-0 bg-white/20 backdrop-blur-sm rounded-lg flex items-center justify-center">
                <div className="text-center p-6">
                  <div className="text-6xl mb-4">🎓</div>
                  <p className="text-lg font-medium">Learning illustration will appear here</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      
      <div className="bg-blue-800 py-6">
        <div className="container mx-auto px-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-center">
            <div>
              <div className="text-3xl font-bold">1000+</div>
              <div className="text-blue-200">Courses</div>
            </div>
            <div>
              <div className="text-3xl font-bold">50K+</div>
              <div className="text-blue-200">Students</div>
            </div>
            <div>
              <div className="text-3xl font-bold">100+</div>
              <div className="text-blue-200">Countries</div>
            </div>
            <div>
              <div className="text-3xl font-bold">4.8/5</div>
              <div className="text-blue-200">Rating</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Hero;