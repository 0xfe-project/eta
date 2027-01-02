import type { PlaceFailure } from "@eta/client-contracts";
import { PLACE_PROBLEMS } from "@eta/client-contracts";
import { wireErrorOf } from "@eta/client-contracts/wire";
import { localizedText } from "../../i18n";

export function placeFailure(error: unknown): PlaceFailure {
  const wire = wireErrorOf(error);
  const problem = wire?.problem;
  const code = PLACE_PROBLEMS.find((code) => code === problem?.code) ?? "other";
  const detail = problem?.params?.detail;
  if (typeof detail === "string" && detail) return { code, detail };
  return code === "other" ? { code, detail: String(wire ?? error) } : { code };
}

export function failureText(failure: PlaceFailure) {
  switch (failure.code) {
    case "offline":
      return localizedText("This machine is offline.", "这台机器已离线。");
    case "timeout":
      return localizedText(
        "The machine did not answer in time. If macOS is asking on that machine for access to a folder (Desktop, Documents, Downloads), allow it there and try again.",
        "机器响应超时。如果目标机器上弹出了文件夹访问授权（桌面、文稿、下载），请在那边允许后重试。",
      );
    case "unsupported":
      return localizedText(
        "This action is unavailable on this machine.",
        "这台机器不支持此操作。",
      );
    case "not_found":
      return localizedText("That folder does not exist.", "这个文件夹不存在。");
    case "denied":
      return localizedText(
        "The machine denied access to this folder. Allow eta-daemon in System Settings → Privacy & Security → Files and Folders on that machine, or pick another folder.",
        "机器不允许访问这个文件夹。请在目标机器的「系统设置 → 隐私与安全性 → 文件与文件夹」中允许 eta-daemon，或换一个文件夹。",
      );
    case "not_directory":
      return localizedText(
        "That path is not a folder.",
        "这个路径不是文件夹。",
      );
    case "exists":
      return localizedText(
        "A folder with that name already exists.",
        "已经有同名的文件夹。",
      );
    case "invalid":
      return localizedText(
        "Enter a valid path, folder name, or repository URL.",
        "请输入有效的路径、文件夹名称或仓库网址。",
      );
    case "not_absolute":
      return localizedText(
        "Enter an absolute path or start with ~.",
        "请输入绝对路径或以 ~ 开头的路径。",
      );
    case "auth":
      return localizedText(
        "Git could not authenticate to this repository.",
        "Git 无法验证该仓库的访问权限。",
      );
    case "network":
      return localizedText(
        "Git could not reach the repository.",
        "Git 无法连接该仓库。",
      );
    case "repo_not_found":
      return localizedText(
        "Git could not find the repository.",
        "Git 找不到该仓库。",
      );
    case "cancelled":
      return localizedText("Clone cancelled.", "已取消克隆。");
    case "no_git":
      return localizedText(
        "Git is unavailable on this machine.",
        "这台机器未安装 Git。",
      );
    case "gh_signed_out":
      return localizedText(
        "GitHub CLI is signed out. Paste a repository URL.",
        "GitHub CLI 尚未登录。请粘贴仓库 URL。",
      );
    default:
      return (
        failure.detail ||
        localizedText(
          "The machine could not complete this action.",
          "机器无法完成该操作。",
        )
      );
  }
}
