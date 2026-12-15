#pragma once
#include <atomic>
#include <condition_variable>
#include <filesystem>
#include <functional>
#include <memory>
#include <optional>
#include <map>
#include <stdexcept>
#include <mutex>
#include <queue>
#include <string>
#include <thread>
#include <vector>
#include "json.hpp"

struct sqlite3;
namespace nas {
namespace fs = std::filesystem;
using json = nlohmann::json;
using Params = std::vector<std::string>;
constexpr const char* Version = "1.6.1";
inline constexpr const char* TimelineClock = "(CASE WHEN taken>0 THEN taken WHEN modified>0 THEN modified ELSE created END)";
inline std::string literalSearch(const std::string& value) {
    std::string result="%";for(char c:value){if(c=='%'||c=='_'||c=='\\')result+='\\';result+=c;}return result+'%';
}

struct Error : std::runtime_error {
    int status;
    std::string code;
    Error(int status, std::string code, std::string message)
        : std::runtime_error(std::move(message)), status(status), code(std::move(code)) {}
};
struct Config {
    std::string name, host, bootstrapAdminPassword;
    fs::path data, web, ffmpeg, file;
    int httpPort = 8787, httpsPort = 9443;
    bool allowExternalHosts = false;
    bool allowInsecureLan = true;
    uint64_t chunkBytes = 8388608, minFree = 268435456, maxFile = 137438953472ULL;
    static Config load(const fs::path& path);
};
std::string randomHex(size_t bytes = 24);
std::string sha256(const void* data, size_t size);
std::string hashFile(const fs::path& path, const std::atomic<bool>* stopping = nullptr);
size_t passwordCharacters(const std::string& value);
std::string passwordHash(const std::string& password, const std::string& salt);
bool secureEqual(const std::string& a, const std::string& b);
uint64_t millis();
uint64_t number(const json& value, const char* field);
std::string text(const json& value, const char* field, size_t maximum, bool optional = false);
std::string readText(const fs::path& path, size_t maximum = 65536);
void writeText(const fs::path& path, const std::string& data);
void consoleText(const std::string& utf8, bool error = false);
fs::path executableDirectory();
struct PhotoPrint {
    uint64_t phash=0, dhash=0;
    unsigned width=0, height=0, color=0, detail=0;
};
PhotoPrint photoPrint(const fs::path& input);
json imageMetadata(const fs::path& input);
void generateVideoThumbnail(const fs::path& executable,const fs::path& input,const fs::path& output,const std::atomic<bool>& stopping);
std::vector<std::string> ipv4Addresses();
void ensureCertificate(const fs::path& data);
std::string certificateFingerprint(const fs::path& path);

class File {
public:
    File(const fs::path& path, bool write, bool create = false);
    ~File();
    File(const File&) = delete;
    uint64_t size();
    size_t read(uint64_t offset, char* buffer, size_t count);
    void write(uint64_t offset, const char* buffer, size_t count);
    void truncate(uint64_t length);
    void flush();
private:
    void* handle_ = nullptr;
    std::mutex mutex_;
};

class Database {
public:
    explicit Database(const fs::path& file);
    ~Database();
    void exec(const std::string& sql, const Params& values = {});
    json query(const std::string& sql, const Params& values = {});
    void transaction(const std::function<void()>& action);
    void backupTo(const fs::path& file);
private:
    sqlite3* db_ = nullptr;
    std::recursive_mutex mutex_;
};

struct Identity {
    std::string userId, username, displayName, role;
    bool admin = false;
    bool canUpload() const { return role == "admin" || role == "member"; }
};

class Store {
public:
    explicit Store(Config config,bool startBackground=true);
    ~Store();
    Config config;
    Database db;
    std::string serverId;
    json login(const json& input);
    Identity authenticate(const std::string& token);
    json users(const Identity& caller);
    json createUser(const json& input, const Identity& caller);
    json updateUser(const std::string& id, const json& input, const Identity& caller);
    void changePassword(const json& input, const Identity& caller);
    json createUpload(const json& input, const Identity& who);
    json upload(const std::string& id, const Identity& who);
    json writeChunk(const std::string& id, const Identity& who, uint64_t offset,
                    uint64_t size, const std::string& digest,
                    const std::function<bool(const std::function<bool(const char*, size_t)>&)>& reader);
    json complete(const std::string& id, const Identity& who);
    json recoverDestination(const std::string& id,const json& input,const Identity& who);
    json cancel(const std::string& id, const Identity& who);
    json assets(const std::string& before, const std::string& category, const std::string& search, int limit = 60, const std::string& order = "created",const std::string& from="",const std::string& to="",const Identity* who=nullptr,const std::string& sort="");
    json calendar(const std::string& type,const std::string& search,int offset,const Identity* who=nullptr);
    json metadataBackup(const Identity& who);
    json metadataBackups(const Identity& who);
    fs::path metadataBackupPath(const std::string& id,const Identity& who);
    void initializeMaintenance();
    json libraryMaintenance(const Identity& who);
    json healthAction(const std::string& action,const json& input,const Identity& who);
    json healthResults(const std::string& before,const Identity& who);
    json backupSchedule(const json& input,const Identity& who);
    void pruneScheduledBackups(unsigned keep);
    json relocationImpact(const std::string& id,const json& input,const Identity& who);
    void audit(const Identity& who,const std::string& action,const std::string& object,const std::string& detail="");
    json auditPage(const std::string& before,const Identity& who);
    void albumMembership(json& items,const std::string& id,const Identity& who);
    json recycledAsset(const std::string& id,const Identity& who);
    fs::path recycledThumbnail(const std::string& id,const Identity& who);
    json albums(const std::string& before,const Identity& who);
    json album(const std::string& id,const Identity& who,bool edit=false);
    json albumItems(const std::string& id,const std::string& before,const std::string& type,const std::string& search,const Identity& who,const std::string& sort="");
    json changeAlbum(const std::string& id,const std::string& action,const json& input,const Identity& who);
    json folders(const std::string& before,const Identity& who,const std::string& parent="*");
    void rebuildFolderTree();
    std::string folderAccessSql(const std::string& folder,const Identity& who);
    std::string assetAccessSql(const std::string& alias,const Identity& who,int level=1);
    void requireAssetAccess(const std::string& id,const Identity& who,int level=1);
    Identity taskIdentity(const json& task);
    json folderPeople(const Identity& who);
    json folderPolicy(const std::string& id,const json* input,const Identity& who);
    json folder(const std::string& id,const Identity& who,bool write=false,bool stats=true);
    json folderItems(const std::string& id,const std::string& before,const std::string& type,const std::string& search,const Identity& who,const std::string& sort="");
    json changeFolder(const std::string& id,const std::string& action,const json& input,const Identity& who);
    json folderMoveOptions(const json& input,const Identity& who);
    std::string resolveFolder(const std::string& id,const Identity& who);
    void folderMembership(json& items,const std::string& folderId);
    json sourceStatus(const json& input, const Identity& who);
    json asset(const std::string& id);
    void assetPermissions(json& rows,const Identity& who);
    json renameAsset(const std::string& id,const json& input,const Identity& who);
    std::string duplicateWhere(const json& input,const Identity& who,Params& args);
    json duplicateReferences(const std::string& id,const Identity& who);
    json duplicates(const json& input,const Identity& who,bool members);
    json cleanDuplicates(const json& input,const Identity& who,bool similar=false);
    json similarPhotos(const json& input,const Identity& who);
    json similarityStatus(const Identity& who,const std::string& action="");
    json ignorePair(const json& input,const Identity& who);
    bool similarPair(const std::string& a,const std::string& b,const json& input);
    json recycle(const json& input,const Identity& who,bool restore);
    json recycled(const std::string& before,const std::string& type,const std::string& search,const Identity& who);
    json purgeAsset(const std::string& id,const json& input,const Identity& who);
    json tasks(const Identity& who);
    json taskPage(const Identity& who, const std::string& before, const std::string& filter);
    json overview(const Identity& caller);
    fs::path originalPath(const json& asset) const;
    std::atomic<bool> stopping{false};
    std::atomic<unsigned> activeUploads{0};
private:
    void initializeSimilarity();
    void similarityWorker();
    std::timed_mutex similaritySearch_;
    std::mutex similarityControl_;
    std::thread similarityThread_, worker_, videoWorker_, metadataWorker_, maintenanceWorker_, scheduleWorker_;
    std::mutex maintenanceStateMutex_;
    json healthState_, backupSchedule_;
    std::atomic<unsigned> healthEpoch_{0};
    void maintenanceWorker();
    void scheduleWorker();
    void checkHealthItem(const json& item,unsigned epoch,unsigned rate);
    std::mutex backupMutex_;
    void initializeTimeline();
    void updateCaptureTime(const json& row);
    void metadataWorker();
    std::mutex queueMutex_, sessionsMutex_;
    std::condition_variable queueCondition_,videoCondition_;
    std::queue<std::string> queue_;
    std::map<std::string, std::weak_ptr<std::mutex>> sessions_;
    std::shared_ptr<std::mutex> sessionMutex(const std::string& id);
    std::string setting(const std::string& key);
    void setting(const std::string& key, const std::string& value);
    void enqueue(const std::string& id);
    void recover();
    void finishPurge(const std::string& id);
    void process(const std::string& id);
    void makePreview(const json& asset);
    json targetCopies(const std::string& hash,uint64_t size,const std::string& folder,const Identity& who);
    json verifyTarget(const std::string& hash,uint64_t size,const std::string& folder,const Identity& who,std::unique_ptr<File>& held);
    void finishCommit(const json& task, const json& asset);
    void worker();
    void videoWorker();
    fs::path part(const std::string& id) const;
    json taskRow(const std::string& id);
    std::string credential(const std::string& id, uint64_t expires);
    void migrateAccounts();
    void initializeFolders();
    void attachFolder(const std::string& requested,const std::string& assetId);
};
}
