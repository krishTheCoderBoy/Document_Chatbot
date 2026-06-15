// import { NavLink, useNavigate } from "react-router-dom";
// import { useAuth } from "../context/AuthContext";
// import { FileText, MessageSquare, Upload, LogOut, Sparkles } from "lucide-react";

// const links = [
//   { to: "/",        icon: <Upload className="w-5 h-5" />,         label: "Documents" },
//   { to: "/chat",    icon: <MessageSquare className="w-5 h-5" />,  label: "Chat" },
// ];

// export default function Sidebar() {
//   const { user, logout } = useAuth();
//   const navigate = useNavigate();

//   function handleLogout() {
//     logout();
//     navigate("/login");
//   }

//   return (
//     <aside className="flex flex-col w-64 bg-brand-900 h-full text-white shrink-0">
//       {/* Logo */}
//       <div className="flex items-center gap-3 px-6 py-6 border-b border-brand-800">
//         <div className="p-2 bg-brand-700 rounded-xl">
//           <Sparkles className="w-5 h-5 text-brand-200" />
//         </div>
//         <div>
//           <p className="font-bold text-lg leading-none">DocRAG</p>
//           <p className="text-brand-400 text-xs mt-0.5">AI Document Chat</p>
//         </div>
//       </div>

//       {/* Nav */}
//       <nav className="flex-1 px-4 py-6 space-y-1">
//         {links.map((l) => (
//           <NavLink
//             key={l.to}
//             to={l.to}
//             end={l.to === "/"}
//             className={({ isActive }) =>
//               `flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all duration-150 ${
//                 isActive
//                   ? "bg-brand-600 text-white shadow-lg"
//                   : "text-brand-300 hover:bg-brand-800 hover:text-white"
//               }`
//             }
//           >
//             {l.icon}
//             {l.label}
//           </NavLink>
//         ))}
//       </nav>

//       {/* User */}
//       <div className="px-4 py-4 border-t border-brand-800">
//         <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-brand-800">
//           <div className="w-8 h-8 rounded-full bg-brand-600 flex items-center justify-center text-sm font-bold">
//             {user?.username?.[0]?.toUpperCase()}
//           </div>
//           <div className="flex-1 min-w-0">
//             <p className="text-sm font-medium truncate">{user?.username}</p>
//             <p className="text-brand-400 text-xs truncate">{user?.email}</p>
//           </div>
//           <button onClick={handleLogout} title="Logout" className="text-brand-400 hover:text-red-400 transition">
//             <LogOut className="w-4 h-4" />
//           </button>
//         </div>
//       </div>
//     </aside>
//   );
// }





import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

import {
  Menu,
  Plus,
  Search,
  StickyNote,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Trash2,
  LogOut,
  Sparkles,
} from "lucide-react";

export default function Sidebar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");

  // Dummy history
  const [history, setHistory] = useState([
    {
      id: 1,
      title: "What is Seaborn",
    },
    {
      id: 2,
      title: "Summarize this document",
    },
    {
      id: 3,
      title: "Explain Machine Learning",
    },
    {
      id: 4,
      title: "Generate Python Code",
    },
  ]);

  const [activeMenu, setActiveMenu] = useState(null);

  const filteredHistory = history.filter((chat) =>
    chat.title.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  const handleRename = (id) => {
    const newName = prompt("Rename chat");

    if (!newName) return;

    setHistory((prev) =>
      prev.map((chat) =>
        chat.id === id
          ? { ...chat, title: newName }
          : chat
      )
    );
  };

  const handleDelete = (id) => {
    setHistory((prev) =>
      prev.filter((chat) => chat.id !== id)
    );
  };

  return (
    <aside
      className={`
        h-screen
        bg-[#312E81]
        text-white
        flex
        flex-col
        transition-all
        duration-300
        ${collapsed ? "w-16" : "w-64"}
      `}
    >
      {/* HEADER */}
      <div className="border-b border-indigo-700">
        <div className="flex items-center justify-between px-4 py-4">
          {!collapsed && (
            <div className="flex items-center gap-3">
              <div className="p-2 bg-indigo-600 rounded-xl">
                <Sparkles className="w-5 h-5" />
              </div>

              <div>
                <h2 className="font-bold text-xl">
                  DocRAG
                </h2>

                <p className="text-xs text-indigo-200">
                  AI Document Chat
                </p>
              </div>
            </div>
          )}

          <button
            onClick={() =>
              setCollapsed(!collapsed)
            }
            className="p-2 rounded-lg hover:bg-indigo-700"
          >
            <Menu size={18} />
          </button>
        </div>
      </div>

      {/* NEW CHAT */}
      <div className="p-4">
        <button
          className="
            w-full
            flex
            items-center
            justify-center
            gap-2
            bg-indigo-500
            hover:bg-indigo-400
            py-3
            rounded-xl
            font-medium
          "
        >
          <Plus size={18} />

          {!collapsed && "New Chat"}
        </button>
      </div>

      {/* SEARCH */}
      {!collapsed && (
        <div className="px-4 pb-3">
          <div className="relative">
            <Search
              size={16}
              className="absolute left-3 top-3 text-indigo-300"
            />

            <input
              type="text"
              placeholder="Search chats..."
              value={searchTerm}
              onChange={(e) =>
                setSearchTerm(e.target.value)
              }
              className="
                w-full
                bg-indigo-800
                rounded-xl
                pl-10
                pr-3
                py-2
                text-sm
                outline-none
                placeholder:text-indigo-300
              "
            />
          </div>
        </div>
      )}

      {/* NOTES */}
      <div className="px-3">
        <button
          className="
            w-full
            flex
            items-center
            gap-3
            px-3
            py-3
            rounded-xl
            hover:bg-indigo-700
          "
        >
          <StickyNote size={18} />

          {!collapsed && "Notes"}
        </button>
      </div>

      {/* HISTORY */}
      <div className="flex-1 overflow-y-auto mt-3 px-3">
        {!collapsed && (
          <div className="text-xs uppercase text-indigo-300 px-3 mb-2">
            History
          </div>
        )}

        {filteredHistory.map((chat) => (
          <div
            key={chat.id}
            className="
              group
              relative
              flex
              items-center
              justify-between
              px-3
              py-3
              rounded-xl
              hover:bg-indigo-700
              cursor-pointer
              mb-1
            "
          >
            <div className="flex items-center gap-3 overflow-hidden">
              <MessageSquare size={16} />

              {!collapsed && (
                <span className="truncate text-sm">
                  {chat.title}
                </span>
              )}
            </div>

            {!collapsed && (
              <div className="relative">
                <button
                  onClick={() =>
                    setActiveMenu(
                      activeMenu === chat.id
                        ? null
                        : chat.id
                    )
                  }
                  className="
                    opacity-0
                    group-hover:opacity-100
                  "
                >
                  <MoreHorizontal size={16} />
                </button>

                {activeMenu === chat.id && (
                  <div
                    className="
                      absolute
                      right-0
                      mt-2
                      w-40
                      bg-white
                      text-black
                      rounded-lg
                      shadow-xl
                      z-50
                    "
                  >
                    <button
                      onClick={() =>
                        handleRename(chat.id)
                      }
                      className="
                        flex
                        items-center
                        gap-2
                        w-full
                        px-4
                        py-2
                        hover:bg-gray-100
                      "
                    >
                      <Pencil size={14} />
                      Rename
                    </button>

                    <button
                      onClick={() =>
                        handleDelete(chat.id)
                      }
                      className="
                        flex
                        items-center
                        gap-2
                        w-full
                        px-4
                        py-2
                        hover:bg-gray-100
                        text-red-500
                      "
                    >
                      <Trash2 size={14} />
                      Delete
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* USER PROFILE */}
      <div className="border-t border-indigo-700 p-3">
        <div
          className="
            flex
            items-center
            gap-3
            bg-indigo-800
            rounded-xl
            p-3
          "
        >
          <div
            className="
              w-10
              h-10
              rounded-full
              bg-indigo-500
              flex
              items-center
              justify-center
              font-bold
            "
          >
            {user?.username?.[0]?.toUpperCase()}
          </div>

          {!collapsed && (
            <>
              <div className="flex-1 min-w-0">
                <div className="font-medium truncate">
                  {user?.username}
                </div>

                <div className="text-xs text-indigo-300 truncate">
                  {user?.email}
                </div>
              </div>

              <button
                onClick={handleLogout}
                className="
                  text-indigo-300
                  hover:text-red-400
                "
              >
                <LogOut size={18} />
              </button>
            </>
          )}
        </div>
      </div>
    </aside>
  );
}