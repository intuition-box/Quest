import { useEffect, useRef } from 'react'

import { Link, useLocation, useParams } from '@remix-run/react'

export const HackathonNavbar = () => {
  const { id } = useParams()
  const location = useLocation()

  const isActive = (path: string) => {
    return location.pathname.includes(path)
  }

  const navRef = useRef<HTMLElement>(null)
  useEffect(() => {
    navRef.current
      ?.querySelector('a.font-bold')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [location.pathname])

  return (
    <nav
      ref={navRef}
      aria-label="Hackathon sections"
      className="flex gap-5 overflow-x-auto whitespace-nowrap rounded-lg bg-gray-800 px-4 py-3 text-white [scrollbar-width:none] md:p-4 [&::-webkit-scrollbar]:hidden"
    >
      <Link
        to={`/app/hackathon/${id}/overview`}
        className={`${isActive('/overview') ? 'font-bold text-white' : 'text-gray-300 hover:text-white'}`}
      >
        Overview
      </Link>
      <Link
        to={`/app/hackathon/${id}/vote`}
        className={`${isActive('/vote') ? 'font-bold text-white' : 'text-gray-300 hover:text-white'}`}
      >
        Vote
      </Link>
      <Link
        to={`/app/hackathon/${id}/details`}
        className={`${isActive('/details') ? 'font-bold text-white' : 'text-gray-300 hover:text-white'}`}
      >
        Details
      </Link>
      <Link
        to={`/app/hackathon/${id}/activity`}
        className={`${isActive('/activity') ? 'font-bold text-white' : 'text-gray-300 hover:text-white'}`}
      >
        Activity Log
      </Link>
      <Link
        to={`/app/hackathon/${id}/graph`}
        className={`${isActive('/graph') ? 'font-bold text-white' : 'text-gray-300 hover:text-white'}`}
      >
        Graph
      </Link>
    </nav>
  )
}
