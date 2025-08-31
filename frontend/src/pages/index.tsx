import Head from 'next/head';
import { useState, useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import CourseCard from '@/components/courses/CourseCard';
import Hero from '@/components/home/Hero';
import FeaturedCourses from '@/components/home/FeaturedCourses';

export default function Home() {
  const { user } = useAuth();
  const [featuredCourses, setFeaturedCourses] = useState([]);
  
  useEffect(() => {
    // Fetch featured courses
    const fetchFeaturedCourses = async () => {
      try {
        const response = await fetch('/api/courses/featured');
        if (response.ok) {
          const data = await response.json();
          setFeaturedCourses(data);
        }
      } catch (error) {
        console.error('Error fetching featured courses:', error);
      }
    };
    
    fetchFeaturedCourses();
  }, []);

  return (
    <>
      <Head>
        <title>LearnConnect - Affordable, Inclusive Learning</title>
        <meta name="description" content="A platform for affordable, inclusive learning focused on quality education" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="/favicon.ico" />
      </Head>
      
      <main className="min-h-screen">
        <Hero />
        
        <section className="py-12 bg-gray-50">
          <div className="container mx-auto px-4">
            <h2 className="text-3xl font-bold mb-8 text-center">Featured Courses</h2>
            <FeaturedCourses courses={featuredCourses} />
          </div>
        </section>
        
        <section className="py-12">
          <div className="container mx-auto px-4">
            <h2 className="text-3xl font-bold mb-8 text-center">How It Works</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              <div className="text-center p-6 bg-white rounded-lg shadow-md">
                <div className="w-16 h-16 bg-blue-100 rounded-full flex items-center justify-center mx-auto mb-4">
                  <span className="text-blue-600 text-2xl font-bold">1</span>
                </div>
                <h3 className="text-xl font-semibold mb-2">Browse Courses</h3>
                <p className="text-gray-600">Explore our wide range of courses designed for all skill levels</p>
              </div>
              
              <div className="text-center p-6 bg-white rounded-lg shadow-md">
                <div className="w-16 h-16 bg-blue-100 rounded-full flex items-center justify-center mx-auto mb-4">
                  <span className="text-blue-600 text-2xl font-bold">2</span>
                </div>
                <h3 className="text-xl font-semibold mb-2">Enroll & Pay</h3>
                <p className="text-gray-600">Choose your payment method - M-Pesa, Stripe, or subscription</p>
              </div>
              
              <div className="text-center p-6 bg-white rounded-lg shadow-md">
                <div className="w-16 h-16 bg-blue-100 rounded-full flex items-center justify-center mx-auto mb-4">
                  <span className="text-blue-600 text-2xl font-bold">3</span>
                </div>
                <h3 className="text-xl font-semibold mb-2">Learn & Grow</h3>
                <p className="text-gray-600">Access course materials, track progress, and get AI tutor support</p>
              </div>
            </div>
          </div>
        </section>
      </main>
    </>
  );
}