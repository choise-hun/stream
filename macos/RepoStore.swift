import Foundation
import JavaScriptCore

// VS Code 명령이 쓰는 저장소 목록(repos.json)을 읽고 고친다. 서버는 이 파일을 읽기만 한다(V1-E3 명세 §4).

struct RepoEntry {
    let repoId: String
    let name: String
    let path: String
    let problem: RepoProblem?
}

enum RepoProblem {
    case folderMissing, invalidId
}

enum RepoStoreError: Error {
    case corrupt
    case unreadable(Error)
    case duplicate(RepoEntry)
    case writeFailed(Error)
}

enum GitRootStatus {
    case root
    case notGit
    case unknown(String)
}

struct RepoStore {
    let fileURL: URL

    func list() throws -> [RepoEntry] {
        Self.entries(in: try load().repos)
    }

    func add(folder: URL) throws -> RepoEntry {
        // URL은 한글 경로를 풀어쓴 형태로 바꾸므로 실제 경로 문자열을 그대로 저장한다.
        let path = Self.realPath(folder.path)
        var (root, repos) = try load()
        if let existing = Self.entries(in: repos).first(where: { Self.isSameFolder($0.path, path) }) {
            throw RepoStoreError.duplicate(existing)
        }

        let objects = repos.compactMap { $0 as? [String: Any] }
        let folderName = (path as NSString).lastPathComponent.precomposedStringWithCanonicalMapping
        let repoId = Self.makeRepoId(from: folderName, taken: Set(objects.compactMap { $0["repoId"] as? String }))
        let nameTaken = objects.contains { Self.displayName(of: $0) == folderName }
        let name = nameTaken ? "\(folderName) (\(repoId))" : folderName

        repos.append(["repoId": repoId, "name": name, "path": path])
        root["repos"] = repos
        try save(root)
        return RepoEntry(repoId: repoId, name: name, path: path, problem: nil)
    }

    /// 목록에 없으면 false이고 파일을 쓰지 않는다.
    func remove(repoId: String, path: String) throws -> Bool {
        var (root, repos) = try load()
        guard let index = repos.firstIndex(where: {
            guard let item = $0 as? [String: Any] else { return false }
            return item["repoId"] as? String == repoId && item["path"] as? String == path
        }) else { return false }
        repos.remove(at: index)
        root["repos"] = repos
        try save(root)
        return true
    }

    static func makeRepoId(from name: String, taken: Set<String>) -> String {
        let maxLength = 32
        var base = ""
        for scalar in name.precomposedStringWithCanonicalMapping.unicodeScalars {
            switch scalar {
            case "a"..."z", "0"..."9":
                base.unicodeScalars.append(scalar)
            case "A"..."Z":
                base += String(scalar).lowercased()
            default:
                if !base.isEmpty, !base.hasSuffix("-") { base += "-" }
            }
        }
        base = trimmingTrailingHyphens(String(base.prefix(maxLength)))
        if base.isEmpty { base = "repo" }

        var candidate = base
        var number = 2
        while taken.contains(candidate) {
            let suffix = "-\(number)"
            candidate = trimmingTrailingHyphens(String(base.prefix(maxLength - suffix.count))) + suffix
            number += 1
        }
        return candidate
    }

    /// 서버의 `isWorkTree`(app/agent/git-runner.js)와 같은 조건이다. 최대 3초 기다리므로 메인 스레드에서 부르지 않는다.
    static func gitRootStatus(of folder: URL, environment: [String: String]) -> GitRootStatus {
        var info = stat()
        if stat(folder.appendingPathComponent(".git").path, &info) != 0 {
            let code = errno
            return code == ENOENT || code == ENOTDIR ? .notGit : .unknown(String(cString: strerror(code)))
        }

        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
        process.arguments = ["git", "rev-parse", "--is-inside-work-tree", "--show-prefix"]
        process.currentDirectoryURL = folder
        process.environment = environment.merging(["GIT_TERMINAL_PROMPT": "0"]) { _, new in new }
        let output = Pipe()
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        let finished = DispatchSemaphore(value: 0)
        process.terminationHandler = { _ in finished.signal() }
        do {
            try process.run()
        } catch {
            return .unknown(error.localizedDescription)
        }
        if finished.wait(timeout: .now() + 3) == .timedOut {
            process.terminate()
            if finished.wait(timeout: .now() + 0.5) == .timedOut {
                kill(process.processIdentifier, SIGKILL)
            }
            return .unknown("3초 안에 끝나지 않음")
        }
        guard process.terminationReason == .exit, process.terminationStatus == 0 else {
            return .unknown("git 종료 코드 \(process.terminationStatus)")
        }
        let text = String(decoding: output.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        return text.trimmingCharacters(in: .whitespacesAndNewlines) == "true" ? .root : .notGit
    }

    /// 심볼릭 링크와 대소문자를 디스크의 실제 경로로 바꾼다. 없는 폴더면 그대로 둔다.
    private static func realPath(_ path: String) -> String {
        guard let real = realpath(path, nil) else { return path }
        defer { free(real) }
        return String(cString: real)
    }

    // MARK: - 파일

    /// 고치지 않을 항목의 값을 잃지 않도록 JSON 객체 그대로 다룬다.
    private func load() throws -> (root: [String: Any], repos: [Any]) {
        let data: Data
        do {
            data = try Data(contentsOf: fileURL)
        } catch where (error as? CocoaError)?.code == .fileReadNoSuchFile {
            return (["version": 1], [])
        } catch {
            throw RepoStoreError.unreadable(error)
        }
        guard Self.isServerReadable(data),
              let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        else { throw RepoStoreError.corrupt }
        guard let value = root["repos"] else { return (root, []) }
        guard let repos = value as? [Any] else { throw RepoStoreError.corrupt }
        return (root, repos)
    }

    /// 서버와 같은 JSON.parse로 확인한다. JSONSerialization은 끝 쉼표를 받아들여 손상 파일을 고쳐 쓰게 된다.
    private static func isServerReadable(_ data: Data) -> Bool {
        guard !data.starts(with: [0xEF, 0xBB, 0xBF]), let text = String(data: data, encoding: .utf8),
              let context = JSContext(), let json = context.objectForKeyedSubscript("JSON") else { return false }
        _ = json.invokeMethod("parse", withArguments: [text])
        return context.exception == nil
    }

    private func save(_ root: [String: Any]) throws {
        do {
            let data = try JSONSerialization.data(
                withJSONObject: root, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
            try (data + Data("\n".utf8)).write(to: try writeTarget(), options: .atomic)
        } catch {
            throw RepoStoreError.writeFailed(error)
        }
    }

    /// 원자적 쓰기는 이름을 바꿔치기하므로, 링크를 유지하려면 링크가 가리키는 파일에 써야 한다.
    private func writeTarget() throws -> URL {
        var target = fileURL
        for _ in 0..<32 {
            guard let link = try? FileManager.default.destinationOfSymbolicLink(atPath: target.path) else { return target }
            target = URL(fileURLWithPath: link, relativeTo: target.deletingLastPathComponent()).absoluteURL
        }
        throw POSIXError(.ELOOP)
    }

    // MARK: - 항목

    /// 메뉴에 보일 항목. `repoId`·`path`가 문자열이 아닌 항목은 뺀다.
    private static func entries(in repos: [Any]) -> [RepoEntry] {
        let objects = repos.compactMap { $0 as? [String: Any] }
        var idCount: [String: Int] = [:]
        for case let repoId as String in objects.map({ $0["repoId"] }) { idCount[repoId, default: 0] += 1 }
        return objects.compactMap { item in
            guard let repoId = item["repoId"] as? String, let path = item["path"] as? String else { return nil }
            let problem: RepoProblem?
            if !isValidId(repoId) || idCount[repoId, default: 0] > 1 {
                problem = .invalidId
            } else if path.utf8.first != UInt8(ascii: "/") || !FileManager.default.fileExists(atPath: path + "/.git") {
                problem = .folderMissing
            } else {
                problem = nil
            }
            return RepoEntry(repoId: repoId, name: displayName(of: item) ?? repoId, path: path, problem: problem)
        }
    }

    /// 서버와 같이 이름이 없으면 `repoId`를 이름으로 쓴다.
    private static func displayName(of item: [String: Any]) -> String? {
        if let name = item["name"] as? String, !name.isEmpty { return name }
        return item["repoId"] as? String
    }

    private static func isValidId(_ repoId: String) -> Bool {
        (1...32).contains(repoId.utf8.count) && repoId.utf8.allSatisfy {
            (UInt8(ascii: "a")...UInt8(ascii: "z")).contains($0)
                || (UInt8(ascii: "0")...UInt8(ascii: "9")).contains($0)
                || $0 == UInt8(ascii: "-")
        }
    }

    private static func isSameFolder(_ a: String, _ b: String) -> Bool {
        if a == b { return true }
        var first = stat()
        var second = stat()
        guard a.utf8.first == UInt8(ascii: "/"), stat(a, &first) == 0, stat(b, &second) == 0 else { return false }
        return first.st_dev == second.st_dev && first.st_ino == second.st_ino
    }

    private static func trimmingTrailingHyphens(_ text: String) -> String {
        var text = text
        while text.hasSuffix("-") { text.removeLast() }
        return text
    }
}
