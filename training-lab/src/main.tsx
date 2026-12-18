import React from "react";
import { createRoot } from "react-dom/client";
import { TrainingLab } from "./TrainingLab";
import "./style.css";
import "./database.css";
import "./advanced.css";
import "./iteration.css";

createRoot(document.getElementById("root")!).render(<React.StrictMode><TrainingLab /></React.StrictMode>);
