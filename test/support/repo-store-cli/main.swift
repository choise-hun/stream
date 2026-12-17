import Foundation

// test/repo-store.test.js가 macos/RepoStore.swift와 함께 컴파일해 쓰는 시험용 진입점. 앱에는 들어가지 않는다.

func reply(_ value: [String: Any]) {
    let data = try! JSONSerialization.data(withJSONObject: value)
    print(String(decoding: data, as: UTF8.self))
    fflush(stdout)
}

func describe(_ entry: RepoEntry) -> [String: Any] {
    let problem: String
    switch entry.problem {
    case .folderMissing: problem = "folderMissing"
    case .invalidId: problem = "invalidId"
    case nil: problem = ""
    }
    return ["repoId": entry.repoId, "name": entry.name, "path": entry.path, "problem": problem]
}

let args = Array(CommandLine.arguments.dropFirst())
do {
    switch args[0] {
    case "list":
        reply(["entries": try RepoStore(fileURL: URL(fileURLWithPath: args[1])).list().map(describe)])
    case "add":
        reply(["entry": describe(try RepoStore(fileURL: URL(fileURLWithPath: args[1])).add(folder: URL(fileURLWithPath: args[2])))])
    case "list-then-add":
        // 선택창이 열린 동안 파일이 바뀌는 상황: 같은 RepoStore로 읽고, 입력을 기다렸다가 추가한다.
        let store = RepoStore(fileURL: URL(fileURLWithPath: args[1]))
        reply(["entries": try store.list().map(describe)])
        _ = readLine()
        reply(["entry": describe(try store.add(folder: URL(fileURLWithPath: args[2])))])
    case "remove":
        reply(["removed": try RepoStore(fileURL: URL(fileURLWithPath: args[1])).remove(repoId: args[2], path: args[3])])
    case "id":
        reply(["repoId": RepoStore.makeRepoId(from: args[1], taken: Set(args.dropFirst(2)))])
    case "git-root":
        switch RepoStore.gitRootStatus(of: URL(fileURLWithPath: args[1]), environment: ProcessInfo.processInfo.environment) {
        case .root: reply(["status": "root"])
        case .notGit: reply(["status": "notGit"])
        case .unknown(let reason): reply(["status": "unknown", "reason": reason])
        }
    default:
        exit(64)
    }
} catch RepoStoreError.corrupt {
    reply(["error": "corrupt"])
} catch RepoStoreError.unreadable {
    reply(["error": "unreadable"])
} catch RepoStoreError.duplicate(let entry) {
    reply(["error": "duplicate", "entry": describe(entry)])
} catch RepoStoreError.writeFailed {
    reply(["error": "writeFailed"])
}
