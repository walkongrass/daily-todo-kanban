import { Plugin } from "siyuan";
import "./index.scss";

export default class DailyTodoPlugin extends Plugin {
    async onload(): Promise<void> {
        console.log("daily-todo loaded");
    }
}
