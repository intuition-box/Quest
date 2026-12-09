import { Outlet } from 'react-router'

export default function App() {
  return (
    <div className="h-screen flex">
      <Outlet />
    </div>
  )
}
