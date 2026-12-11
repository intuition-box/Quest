import { Outlet } from "react-router";

export default function App() {
  return (
    <div className="flex h-screen">
      <Outlet />
    </div>
  );
}
