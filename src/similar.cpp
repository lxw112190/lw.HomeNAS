#include "core.hpp"
#include "sqlite3.h"
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <set>
#include <unordered_map>
#include <unordered_set>

namespace nas {
namespace {
const std::string active =
    " FROM assets a JOIN photo_prints p ON p.asset_id=a.id AND p.digest=a.sha256"
    " WHERE a.category='image' AND a.state='READY' AND NOT EXISTS(SELECT 1 FROM asset_trash t WHERE t.asset_id=a.id)";
const std::string cols="p.ph,p.dh,p.w,p.h,p.color,p.detail";
const std::string scanKey="photo_scan";
struct Limits { int ph,dh,color,ratio; };
Limits limits(const json& input){
    auto mode=text(input,"mode",12,true);
    if(mode.empty()||mode=="strict")return {3,5,18,3};
    if(mode=="standard")return {5,9,32,9};
    if(mode=="loose")return {7,14,55,20};
    throw Error(400,"INVALID_MODE","相似程度无效");
}
int bits(uint64_t n){
    n-=(n>>1)&0x5555555555555555ULL;
    n=(n&0x3333333333333333ULL)+((n>>2)&0x3333333333333333ULL);
    return static_cast<int>((((n+(n>>4))&0x0f0f0f0f0f0f0f0fULL)*0x0101010101010101ULL)>>56);
}
bool matches(const PhotoPrint& x,const PhotoPrint& y,Limits t){
    if(bits(x.phash^y.phash)>t.ph||bits(x.dhash^y.dhash)>t.dh)return false;
    double a=double(x.width)*y.height,b=double(y.width)*x.height;
    if(!a||!b||std::abs(a-b)*100>t.ratio*std::max(a,b))return false;
    for(int k:{0,8,16})
        if(std::abs(int((x.color>>k)&255)-int((y.color>>k)&255))>t.color)return false;
    return true;
}
PhotoPrint decode(const json& row){
    return {number(row,"ph"),number(row,"dh"),unsigned(number(row,"w")),unsigned(number(row,"h")),unsigned(number(row,"color")),unsigned(number(row,"detail"))};
}
std::string pairKey(const std::string& a,const std::string& b){return a<b?a+b:b+a;}
struct Entry {
    std::string id,digest;
    PhotoPrint hash;
    uint64_t size;
    bool exif;
    double rank() const {
        // Resolution dominates. Metadata and edge strength are tie-breakers, not proof of originality.
        return double(hash.width)*hash.height*(1+(exif?.12:0)+std::min(100u,hash.detail)*.0005);
    }
};
}

void Store::initializeSimilarity(){
    db.exec(R"SQL(
      CREATE TABLE IF NOT EXISTS photo_prints(
        asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
        digest TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0,
        ph TEXT,dh TEXT,w INTEGER,h INTEGER,color INTEGER,detail INTEGER);
      CREATE INDEX IF NOT EXISTS photo_pending_queue ON photo_prints(version) WHERE version=0;
      CREATE INDEX IF NOT EXISTS photo_reuse ON photo_prints(digest) WHERE version=1;
      CREATE TABLE IF NOT EXISTS photo_ignored(
        account TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        first_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        second_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        PRIMARY KEY(account,first_id,second_id));
      CREATE INDEX IF NOT EXISTS ignored_first ON photo_ignored(first_id);
      CREATE INDEX IF NOT EXISTS ignored_second ON photo_ignored(second_id);
      CREATE TRIGGER IF NOT EXISTS photo_enqueue AFTER INSERT ON assets WHEN new.category='image'
        BEGIN INSERT OR IGNORE INTO photo_prints(asset_id,digest) VALUES(new.id,new.sha256); END;
      INSERT OR IGNORE INTO photo_prints(asset_id,digest) SELECT id,sha256 FROM assets WHERE category='image';
    )SQL");
    // Positive version = indexed, negative = skipped, zero = pending.
    if(setting("photo_algorithm")!="1")db.transaction([&]{
        db.exec("UPDATE photo_prints SET version=0");setting("photo_algorithm","1");
    });
}
void Store::similarityWorker(){
    using namespace std::chrono_literals;
    while(!stopping){
        try{
            auto state=setting(scanKey);
            if(state!="paused"){
                // Pending partial index, newest first: a fresh upload should not wait for a whole legacy library.
                auto rows=db.query("SELECT a.id,a.path,a.sha256 FROM photo_prints p INDEXED BY photo_pending_queue "
                    "CROSS JOIN assets a ON a.id=p.asset_id AND a.sha256=p.digest "
                    "WHERE p.version=0 AND a.state='READY' AND a.category='image' "
                    "AND NOT EXISTS(SELECT 1 FROM asset_trash t WHERE t.asset_id=a.id) ORDER BY p.rowid DESC LIMIT 1");
                if(!rows.empty()){
                    const auto& row=rows[0];
                    std::string id=row["id"];
                    auto mutex=sessionMutex("asset:"+id);
                    {
                        std::lock_guard<std::mutex> guard(*mutex);
                        if(db.query("SELECT 1"+active+" AND a.id=? AND p.version=0",{id}).empty())continue;
                        auto cached=db.query("SELECT * FROM photo_prints WHERE digest=? AND version=1 LIMIT 1",{row["sha256"]});
                        PhotoPrint print;
                        bool ok=true;
                        try{
                            if(!cached.empty())print=decode(cached[0]);
                            else print=photoPrint(originalPath(row));
                        }catch(...){ok=false;}
                        std::lock_guard<std::mutex> control(similarityControl_);
                        if(!stopping&&setting(scanKey)==state)
                            db.exec("UPDATE photo_prints SET version=?,ph=?,dh=?,w=?,h=?,color=?,detail=? WHERE asset_id=? AND version=0",
                                {ok?"1":"-1",std::to_string(print.phash),std::to_string(print.dhash),std::to_string(print.width),
                                std::to_string(print.height),std::to_string(print.color),std::to_string(print.detail),id});
                    }
                    std::this_thread::sleep_for(activeUploads.load()?100ms:12ms);
                    continue;
                }
            }
        }catch(...){if(stopping)return;}
        std::this_thread::sleep_for(500ms);
    }
}
json Store::similarityStatus(const Identity& who,const std::string& action){
    if(!action.empty()){
        if(!who.admin)throw Error(403,"ADMIN_REQUIRED","仅管理员可管理照片扫描");
        std::lock_guard<std::mutex> guard(similarityControl_);
        db.transaction([&]{
            if(action=="pause")setting(scanKey,"paused");
            else if(action=="cancel"){
                db.exec("UPDATE photo_prints SET version=-2 WHERE version=0 AND asset_id IN (SELECT a.id"+active+" AND p.version=0)");
                setting(scanKey,"running");
            }
            else if(action=="resume"||action=="retry"){
                if(action=="resume")db.exec("UPDATE photo_prints SET version=0 WHERE version=-2");
                if(action=="retry")db.exec("UPDATE photo_prints SET version=0 WHERE version=-1");
                setting(scanKey,"running");
            }else throw Error(400,"INVALID_ACTION","扫描操作无效");
            audit(who,"photo.scan",action);
        });
    }
    auto result=db.query("SELECT count(*) AS total,count(CASE WHEN p.version=0 THEN 1 END) AS pending,"
        "count(CASE WHEN p.version=-1 THEN 1 END) AS skipped,count(CASE WHEN p.version=-2 THEN 1 END) AS cancelled"+active+" AND "+assetAccessSql("a",who))[0];
    auto state=setting(scanKey);
    result["state"]=state.empty()?"running":state;
    return result;
}
bool Store::similarPair(const std::string& a,const std::string& b,const json& input){
    auto r=db.query("SELECT a.sha256,"+cols+active+" AND p.version=1 AND a.id IN (?,?)",{a,b});
    return r.size()==2&&r[0]["sha256"]!=r[1]["sha256"]&&matches(decode(r[0]),decode(r[1]),limits(input));
}
json Store::ignorePair(const json& input,const Identity& who){
    auto a=text(input,"first",48),b=text(input,"second",48);
    if(a>b)std::swap(a,b);
    bool undo=input.value("undo",false);
    db.transaction([&]{
        auto rows=db.query("SELECT a.id"+active+" AND a.id IN (?,?) AND "+assetAccessSql("a",who),{a,b});
        if(rows.size()!=2||(!undo&&!similarPair(a,b,input)))throw Error(409,"PAIR_CHANGED","照片或权限已改变，请刷新");
        if(undo)db.exec("DELETE FROM photo_ignored WHERE account=? AND first_id=? AND second_id=?",{who.userId,a,b});
        else db.exec("INSERT OR IGNORE INTO photo_ignored(account,first_id,second_id) VALUES(?,?,?)",{who.userId,a,b});
    });
    return {{"ignored",!undo}};
}

namespace {
// Read a compact snapshot on a separate WAL reader, without holding the upload connection mutex.
std::vector<Entry> readPhotos(const fs::path& file,const std::string& sql,const Params& args,const std::atomic<bool>& stop,size_t& waiting){
    sqlite3* raw=nullptr;
    int rc=sqlite3_open_v2(file.u8string().c_str(),&raw,SQLITE_OPEN_READONLY,nullptr);
    std::unique_ptr<sqlite3,decltype(&sqlite3_close)> db(raw,sqlite3_close);
    auto check=[](int code){if(code!=SQLITE_OK)throw Error(503,"SCAN_BUSY","暂时无法读取照片索引，请重试");};
    check(rc);
    sqlite3_busy_timeout(raw,3000);
    sqlite3_stmt* statement=nullptr;
    check(sqlite3_prepare_v2(raw,sql.c_str(),-1,&statement,nullptr));
    std::unique_ptr<sqlite3_stmt,decltype(&sqlite3_finalize)> stmt(statement,sqlite3_finalize);
    int n=0;
    for(auto& arg:args)check(sqlite3_bind_text(statement,++n,arg.c_str(),-1,SQLITE_TRANSIENT));
    auto str=[&](int i){auto p=sqlite3_column_text(statement,i);return p?reinterpret_cast<const char*>(p):"";};
    auto integer=[&](int i){return static_cast<unsigned>(sqlite3_column_int(statement,i));};
    std::vector<Entry> result;
    while((rc=sqlite3_step(statement))==SQLITE_ROW){
        if(stop)throw Error(503,"STOPPING","服务正在停止");
        if(integer(10)==0){++waiting;continue;}
        result.push_back({str(0),str(1),{std::stoull(str(2)),std::stoull(str(3)),integer(4),integer(5),integer(6),integer(7)},
            static_cast<uint64_t>(sqlite3_column_int64(statement,8)),integer(9)!=0});
    }
    if(rc!=SQLITE_DONE)check(rc);
    return result;
}
}
json Store::similarPhotos(const json& input,const Identity& who){
    auto t=limits(input);
    auto source=text(input,"source",48,true);
    auto page=input.contains("page")?number(input,"page"):0;
    bool ignoredOnly=input.value("ignored",false);
    std::unique_lock<std::timed_mutex> search(similaritySearch_,std::defer_lock);
    if(!search.try_lock_for(std::chrono::milliseconds(input.value("summary",false)?0:3000)))
        throw Error(429,"SEARCH_BUSY","已有相似照片查询，请稍后刷新");
    std::unordered_set<std::string> recent;
    if(input.contains("recent")){
        const auto& ids=input.at("recent");
        if(!ids.is_array()||ids.empty()||ids.size()>200)throw Error(400,"INVALID_BATCH","仅支持1至200张新照片");
        for(const auto& id:ids){
            if(!id.is_string()||id.get_ref<const std::string&>().size()!=48)throw Error(400,"INVALID_ID","照片标识无效");
            recent.insert(id);
        }
    }
    auto filter=input;
    filter["type"]="image";
    Params args;
    auto where=duplicateWhere(filter,who,args);
    where.insert(where.find(" WHERE ")," JOIN photo_prints p ON p.asset_id=a.id AND p.digest=a.sha256");
    auto scope=where+" AND p.version=1";
    // Count pending items in the same read snapshot as the candidate set. A scan
    // completing halfway through this query must still cause a client retry.
    auto queryArgs=args;
    auto queryScope=scope;
    if(!recent.empty()){
        std::string slots;
        for(const auto& id:recent){slots+=slots.empty()?"?":",?";queryArgs.push_back(id);}
        queryScope=where+" AND (p.version=1 OR (p.version=0 AND a.id IN ("+slots+")))";
    }
    size_t waiting=0;
    auto photos=readPhotos(config.data/"catalog.db","SELECT a.id,a.sha256,"+cols+
        ",a.size,a.taken>0,p.version"+queryScope,queryArgs,stopping,waiting);
    std::sort(photos.begin(),photos.end(),[&](const Entry& a,const Entry& b){
        if(a.rank()!=b.rank())return a.rank()>b.rank();
        if(a.size!=b.size)return a.size>b.size;
        if(!recent.empty()&&recent.count(a.id)!=recent.count(b.id))return recent.count(a.id)>0;
        return a.id<b.id;
    });
    auto ignored=db.query("SELECT first_id,second_id FROM photo_ignored WHERE account=? ORDER BY first_id,second_id",{who.userId});
    std::unordered_set<std::string> skip;
    for(auto& pair:ignored)skip.insert(pair["first_id"].get<std::string>()+pair["second_id"].get<std::string>());
    std::vector<std::vector<size_t>> groups;
    // Split groups into small cards. Every candidate matches its anchor directly.
    std::unordered_map<size_t,size_t> last;
    auto add=[&](size_t anchor,size_t other){
        auto it=last.find(anchor);
        if(it==last.end()||groups[it->second].size()>=8){
            last[anchor]=groups.size();
            groups.push_back({anchor});
        }
        groups[last[anchor]].push_back(other);
    };
    auto compatible=[&](size_t a,size_t b){
        const auto& x=photos[a];const auto& y=photos[b];
        return x.digest!=y.digest&&matches(x.hash,y.hash,t)&&(skip.empty()||!skip.count(pairKey(x.id,y.id)));
    };
    std::string sourceState;
    if(ignoredOnly){
        std::unordered_map<std::string,size_t> ids;
        for(size_t i=0;i<photos.size();i++)ids[photos[i].id]=i;
        for(auto& pair:ignored){
            auto a=ids.find(pair["first_id"]),b=ids.find(pair["second_id"]);
            if(a!=ids.end()&&b!=ids.end())groups.push_back({a->second,b->second});
        }
    }else if(!source.empty()){
        auto it=std::find_if(photos.begin(),photos.end(),[&](const Entry& e){return e.id==source;});
        if(it==photos.end()){
            auto params=args;params.push_back(source);
            auto r=db.query("SELECT p.version"+where+" AND a.id=?",params);
            if(r.empty())throw Error(404,"NO_PHOTO","照片不可见或已移除");
            sourceState=r[0]["version"]=="-1"?"skipped":r[0]["version"]=="-2"?"cancelled":"pending";
        }else{
            size_t i=it-photos.begin();
            for(size_t j=0;j<photos.size();j++)if(compatible(i,j))add(i,j);
            sourceState="ready";
        }
    }else{
        // Multi-index Hamming search. At distance <=7 at least one 16-bit
        // partition differs by <=1 bit. Index only anchors, avoiding transitive chains.
        std::vector<std::vector<size_t>> buckets(4*65536);
        std::unordered_set<std::string> seen;
        auto deadline=std::chrono::steady_clock::now()+std::chrono::seconds(15);
        for(size_t i=0;i<photos.size();i++){
            if(i%128==0&&(stopping||std::chrono::steady_clock::now()>deadline))
                throw Error(503,"NARROW_SEARCH","候选过多，请缩小目录或时间范围");
            auto& photo=photos[i];
            if(!seen.insert(photo.digest).second)continue; // Byte-identical copies have their own review flow.
            size_t match=i;
            for(int k=0;k<4&&match==i;k++){
                auto key=k*65536+unsigned((photo.hash.phash>>(16*k))&65535);
                for(unsigned flip=0;flip<=(t.ph<4?0u:16u)&&match==i;flip++){
                    for(auto j:buckets[key^(flip?1u<<(flip-1):0u)])if(compatible(i,j)){match=j;break;}
                }
            }
            if(match!=i)add(match,i);
            else for(int k=0;k<4;k++)buckets[k*65536+((photo.hash.phash>>(16*k))&65535)].push_back(i);
        }
    }
    if(!recent.empty()){
        groups.erase(std::remove_if(groups.begin(),groups.end(),[&](const auto& group){
            return std::none_of(group.begin(),group.end(),[&](size_t n){return recent.count(photos[n].id);});
        }),groups.end());
    }
    constexpr size_t perPage=4;
    auto lastPage=groups.empty()?0:(groups.size()-1)/perPage;
    size_t current=std::min<size_t>(page,lastPage);
    json result={{"page",current},{"last",lastPage},{"groups",groups.size()},{"items",json::array()},{"source_state",sourceState}};
    if(!recent.empty())result["waiting"]=std::to_string(waiting);
    if(input.value("summary",false))return result;
    // Recheck scope, permissions and references together after the CPU-intensive search.
    db.transaction([&]{
        std::string fields="SELECT a.id,a.name,a.size,a.sha256,a.created,a.modified,a.taken,a.preview,a.category,a.mime,p.w AS width,p.h AS height";
        for(size_t i=current*perPage;i<std::min(groups.size(),(current+1)*perPage);i++){
            auto& group=groups[i];
            json members=json::array();
            auto best=*std::min_element(group.begin(),group.end());
            for(auto j:group){
                auto params=args;params.push_back(photos[j].id);
                auto rows=db.query(fields+scope+" AND a.id=?",params);
                if(rows.empty())throw Error(409,"SCOPE_CHANGED","照片或权限已变化，请刷新");
                assetPermissions(rows,who);
                auto& row=rows[0];
                row["references"]=duplicateReferences(row["id"],who);
                if(!ignoredOnly){
                    // Candidates matching the same anchor need not match one another.
                    auto& peers=row["matched_ids"]=json::array();
                    for(auto other:group)if(compatible(j,other))peers.push_back(photos[other].id);
                }
                if(j==best)row["reason"]=photos[j].exif?"综合分辨率、画面细节和拍摄时间推荐":"综合分辨率、画面细节和文件大小推荐";
                members.push_back(std::move(row));
            }
            result["items"].push_back({{"members",members},{"recommended_id",photos[best].id}});
        }
    });
    return result;
}
}
