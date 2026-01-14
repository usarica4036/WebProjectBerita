const multer = require('multer');
const mammoth = require('mammoth');
const path = require('path');
const fs = require('fs');
const bodyParser = require('body-parser');
const bcrypt = require('bcrypt');
const session = require('express-session');
const express = require('express');
const mysql = require('mysql2');

const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http, {
    cors: { origin: "*"}
});

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        let dir = '';
        
        if (file.fieldname === 'fotoProfil') {
            dir = './public/uploads/profil/';
        } else {
            dir = './public/uploads/berita-docx/';
        }

        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        
        cb(null, dir);
    },
    filename: (req, file, cb) => {
        cb(null, Date.now() + '-' + file.originalname.replace(/\s+/g, '_'));
    }
});

const upload = multer({ storage: storage });

app.use(express.json()); 
app.use(express.urlencoded({ extended: true }));

const db = mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: '',
    database: 'database_berita' 
});

db.connect((err) => {
    if (err) {
        console.error('yah, koneksi ke database gagal nih...', err);
    } else {
        console.log('Database sudah terhubung & Socket.io aktif!');
    }
});

app.get('/api/search', (req, res) => {
    const query = req.query.q;

    const sql = "SELECT judul, kategori, link_berita FROM isi_berita WHERE judul LIKE ? OR kategori LIKE ? LIMIT 5";
    const searchTerm = `%${query}%`;
    
    db.query(sql, [searchTerm, searchTerm], (err, results) => {
        if (err) return res.status(500).json([]);
        res.json(results);
    });
});

app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());

app.use(session({
    secret: 'secret-key-news-peppers',
    resave: false,
    saveUninitialized: true
}));

app.set('view engine', 'ejs');
app.use(express.static('public'));

// FUNGSI PROTEKSI (Cukup sekali saja)
function proteksiHalaman(req, res, next) {
    if (req.session.loggedin) {
        next();
    } else {
        res.redirect('/login');
    }
}


app.get('/', (req, res) => {
    res.render('utama', { user: req.session.user });
});

app.get('/dashboard', proteksiHalaman, (req, res) => {
    const userId = req.session.user.id;

    const sqlUser = `
        SELECT u.*, 
        (SELECT COUNT(*) FROM isi_berita WHERE penulis_id = u.id) as total_tulis,
        (SELECT COUNT(*) FROM track_baca WHERE user_id = u.id) as total_baca 
        FROM users u WHERE u.id = ?`;

    const sqlHistory = `
        SELECT b.id, b.judul, b.kategori, b.link_berita, h.tanggal_baca 
        FROM track_baca h
        JOIN isi_berita b ON h.berita_id = b.id
        WHERE h.user_id = ?
        ORDER BY h.tanggal_baca DESC`;

    db.query(sqlUser, [userId], (err, userResults) => {
        if (err) throw err;
        
        db.query(sqlHistory, [userId], (err, historyResults) => {
            if (err) throw err;
            
            res.render('dashboard', { 
                user: userResults[0], 
                histori: historyResults // Kirim data histori ke EJS
            });
        });
    });
});

app.post('/update-foto', proteksiHalaman, upload.single('fotoProfil'), (req, res) => {
    if (!req.file) return res.redirect('/dashboard');

    const fotoBaru = req.file.filename;
    const userId = req.session.user.id;

    const sql = "UPDATE users SET foto = ? WHERE id = ?";
    db.query(sql, [fotoBaru, userId], (err, result) => {
        if (err) throw err;
        
        // Update session agar foto di dashboard langsung berubah
        req.session.user.foto = fotoBaru;
        
        res.redirect('/dashboard');
    });
});

app.get('/profil/:username', (req, res) => {
    const username = req.params.username;

    // Ambil data user dan total berita yang pernah ditulis
    const sqlUser = `
        SELECT username, foto, bio, is_verified, 
        (SELECT COUNT(*) FROM isi_berita WHERE penulis_id = users.id) as total_tulis 
        FROM users WHERE username = ?`;

    db.query(sqlUser, [username], (err, result) => {
        if (err || result.length === 0) return res.status(404).send("User tidak ditemukan");

        const profilUser = result[0];
        
        // Ambil daftar berita yang ditulis oleh user ini untuk dipamerkan
        const sqlBerita = "SELECT * FROM isi_berita WHERE penulis_id = (SELECT id FROM users WHERE username = ?) ORDER BY tanggal DESC";
        
        db.query(sqlBerita, [username], (err, daftarBerita) => {
            res.render('profilPublik', { 
                profil: profilUser, 
                berita: daftarBerita,
                user: req.session.user || null // Untuk header tetap tahu siapa yang login
            });
        });
    });
});

app.post('/api/track-baca', (req, res) => {
    // TAMBAHKAN INI UNTUK CEK DI TERMINAL VSCODE
    console.log("Data diterima server:", req.body);
    console.log("User yang login:", req.session.user ? req.session.user.id : "Tidak ada");

    if (!req.session.loggedin) return res.status(401).json({ message: "Harus login" });
    
    const { berita_id } = req.body;
    const user_id = req.session.user.id;

    if (!berita_id) return res.status(400).json({ message: "ID Berita kosong" });

    const sqlInsert = "INSERT IGNORE INTO track_baca (user_id, berita_id) VALUES (?, ?)";
    db.query(sqlInsert, [user_id, berita_id], (err, result) => {
        if (err) {
            console.error("Database Error:", err);
            return res.status(500).json({ success: false });
        }
        console.log("Berhasil simpan ke DB, ID:", result.insertId);
        res.json({ success: true });
    });
});


app.get('/politik', (req, res) => {
    const sqlUtama = "SELECT isi_berita.id, isi_berita.judul, isi_berita.kategori, isi_berita.link_berita, isi_berita.tanggal, users.username FROM isi_berita JOIN users ON isi_berita.penulis_id = users.id WHERE kategori = 'politik' AND tipe_berita = 'utama' ORDER BY tanggal DESC";
    const sqlBiasa = "SELECT isi_berita.id, isi_berita.judul, isi_berita.kategori, isi_berita.link_berita, isi_berita.tanggal, users.username FROM isi_berita JOIN users ON isi_berita.penulis_id = users.id WHERE kategori = 'politik' AND tipe_berita = 'biasa' ORDER BY tanggal DESC";

    db.query(sqlUtama, (err, resultsUtama) => {
        if (err) throw err;
        db.query(sqlBiasa, (err, resultsBiasa) => {
            if (err) throw err;
            res.render('politik', { 
                user: req.session.user || null,
                daftarBeritaUtama: resultsUtama, 
                daftarBeritaBiasa: resultsBiasa 
            });
        });
    });
});

// Route Kategori Lain
app.get('/olahraga', (req, res) => {
    const sqlUtama = "SELECT isi_berita.id, isi_berita.judul, isi_berita.kategori, isi_berita.link_berita, isi_berita.tanggal, users.username FROM isi_berita JOIN users ON isi_berita.penulis_id = users.id WHERE kategori = 'olahraga' AND tipe_berita = 'utama' ORDER BY tanggal DESC";
    const sqlBiasa = "SELECT isi_berita.id, isi_berita.judul, isi_berita.kategori, isi_berita.link_berita, isi_berita.tanggal, users.username FROM isi_berita JOIN users ON isi_berita.penulis_id = users.id WHERE kategori = 'olahraga' AND tipe_berita = 'biasa' ORDER BY tanggal DESC";

    db.query(sqlUtama, (err, resultsUtama) => {
        if (err) throw err;
        db.query(sqlBiasa, (err, resultsBiasa) => {
            if (err) throw err;
            res.render('olahraga', { 
                user: req.session.user || null,
                daftarBeritaUtama: resultsUtama, 
                daftarBeritaBiasa: resultsBiasa 
            });
        });
    });
});


app.get('/ekonomi', (req, res) => {
    const sqlUtama = "SELECT isi_berita.id, isi_berita.judul, isi_berita.kategori, isi_berita.link_berita, isi_berita.tanggal, users.username FROM isi_berita JOIN users ON isi_berita.penulis_id = users.id WHERE kategori = 'ekonomi' AND tipe_berita = 'utama' ORDER BY tanggal DESC";
    const sqlBiasa = "SELECT isi_berita.id, isi_berita.judul, isi_berita.kategori, isi_berita.link_berita, isi_berita.tanggal, users.username FROM isi_berita JOIN users ON isi_berita.penulis_id = users.id WHERE kategori = 'ekonomi' AND tipe_berita = 'biasa' ORDER BY tanggal DESC";

    db.query(sqlUtama, (err, resultsUtama) => {
        if (err) throw err;
        db.query(sqlBiasa, (err, resultsBiasa) => {
            if (err) throw err;
            res.render('ekonomi', { 
                user: req.session.user || null,
                daftarBeritaUtama: resultsUtama, 
                daftarBeritaBiasa: resultsBiasa 
            });
        });
    });
});


app.get('/hiburan', (req, res) => {
    const sqlUtama = "SELECT isi_berita.id, isi_berita.judul, isi_berita.kategori, isi_berita.link_berita, isi_berita.tanggal, users.username FROM isi_berita JOIN users ON isi_berita.penulis_id = users.id WHERE kategori = 'hiburan' AND tipe_berita = 'utama' ORDER BY tanggal DESC";
    const sqlBiasa = "SELECT isi_berita.id, isi_berita.judul, isi_berita.kategori, isi_berita.link_berita, isi_berita.tanggal, users.username FROM isi_berita JOIN users ON isi_berita.penulis_id = users.id WHERE kategori = 'hiburan' AND tipe_berita = 'biasa' ORDER BY tanggal DESC";

    db.query(sqlUtama, (err, resultsUtama) => {
        if (err) throw err;
        db.query(sqlBiasa, (err, resultsBiasa) => {
            if (err) throw err;
            res.render('hiburan', { 
                user: req.session.user || null,
                daftarBeritaUtama: resultsUtama, 
                daftarBeritaBiasa: resultsBiasa 
            });
        });
    });
});


app.get('/login', (req, res) => {
    res.render('login', { user: req.session.user || null });
});

app.post('/login', (req, res) => {
    const { username, password } = req.body;
    const sql = "SELECT * FROM users WHERE username = ? OR email = ?";
    
    db.query(sql, [username, username], (err, result) => {
        if (err) return res.send("Error");

        if (result.length > 0) {
            const user = result[0];
            
            if (password === user.password) {
                req.session.loggedin = true; 
                req.session.user = user; 
                
                return res.redirect('/'); 
            } else {
                return res.send("<script>alert('Password salah!'); window.location='/login';</script>");
            }
        } else {
            return res.send("<script>alert('User tidak ketemu!'); window.location='/login';</script>");
        }
    });
});

const cekVerifikasi = (req, res, next) => {
    if (req.session.user && req.session.user.is_verified == 1) {
        next();
    } else {
        res.status(403).send("Akses Ditolak: Akun Anda belum terverifikasi sebagai penulis.");
    }
};

app.get('/upload-berita', proteksiHalaman, cekVerifikasi, (req, res) => {
    res.render('uploadBerita', { user: req.session.user });
});

app.post('/proses-upload', proteksiHalaman, cekVerifikasi, upload.single('fileBerita'), async (req, res) => {
    try {
        const { judul, kategori, tipe_berita, link_berita } = req.body;
        const penulis_id = req.session.user.id;
        let htmlContent = '';

        if (req.file) {
            const result = await mammoth.convertToHtml({ path: req.file.path });
            htmlContent = result.value; 
        }

        const sql = "INSERT INTO isi_berita (judul, kategori, tipe_berita, link_berita, isi_html, penulis_id, tanggal) VALUES (?, ?, ?, ?, ?, ?, NOW())";
        
        db.query(sql, [judul, kategori, tipe_berita, link_berita, htmlContent, penulis_id], (err, result) => {
            if (err) {
                console.error(err);
                return res.status(500).send("Database Error");
            }

            console.log("Mengirim sinyal notifikasi untuk berita:", judul);

            io.emit('notifBeritaBaru', { judul: judul, kategori: kategori });

            res.redirect('/upload-berita');
        });
    } catch (error) { 
        console.error(error);
        res.status(500).send("System Error"); 
    }
});

app.get('/kelola-berita', proteksiHalaman, cekVerifikasi, (req, res) => {
    const userId = req.session.user.id;
    
    const sql = "SELECT * FROM isi_berita WHERE penulis_id = ? ORDER BY tanggal DESC";

    db.query(sql, [userId], (err, results) => {
        if (err) throw err;

        const beritaUtama = results.filter(b => b.tipe_berita === 'utama');
        const beritaBiasa = results.filter(b => b.tipe_berita === 'biasa');

        res.render('kelolaBerita', { 
            user: req.session.user, 
            beritaUtama: beritaUtama, 
            beritaBiasa: beritaBiasa 
        });
    });
});

app.get('/hapus-berita/:id', proteksiHalaman, cekVerifikasi, (req, res) => {
    const beritaId = req.params.id;
    const penulisId = req.session.user.id;

    const sqlHapusHistori = "DELETE FROM track_baca WHERE berita_id = ?";
    
    db.query(sqlHapusHistori, [beritaId], (err, result) => {
        if (err) {
            console.error("Gagal hapus histori:", err);
            return res.status(500).send("Gagal membersihkan histori berita.");
        }

        const sqlHapusBerita = "DELETE FROM isi_berita WHERE id = ? AND penulis_id = ?";
        db.query(sqlHapusBerita, [beritaId, penulisId], (err, result) => {
            if (err) {
                console.error("Gagal hapus berita:", err);
                return res.status(500).send("Gagal menghapus berita.");
            }
            
            res.redirect('/upload-berita');
        });
    });
});

app.get('/baca/:id', (req, res) => {
    const beritaId = req.params.id;

    const sql = "SELECT * FROM isi_berita WHERE id = ?";

    db.query(sql, [beritaId], (err, result) => {
        if (err || result.length === 0) {
            return res.status(404).send("Berita tidak ditemukan");
        }
        
        res.render('bacaBerita', { 
            berita: result[0],
            user: req.session.user || null
        });
    });
});

app.get('/register', (req, res) => {
    res.render('register', { user: req.session.user || null });
});

app.post('/register', (req, res) => {
    const { username, email, password, confirmPassword } = req.body;
    if (password !== confirmPassword) return res.send("Password tidak cocok");

    // Hapus bcrypt.hash, simpan password langsung
    const sql = "INSERT INTO users(username, email, password) VALUES (?, ?, ?)";
    db.query(sql, [username, email, password], (err) => {
        if (err) return res.status(500).send("Gagal");
        res.redirect('/login');
    });
});

app.get('/logout', (req, res) => {
    req.session.destroy();
    res.redirect('/');
});

app.get('/search', (req, res) => {
    const query = req.query.q;
    if (!query) return res.redirect('/');
    // Tambahkan link_berita di SELECT
    const sql = "SELECT judul, kategori, link_berita, tanggal FROM isi_berita WHERE judul LIKE ? OR kategori LIKE ? ORDER BY tanggal DESC";
    db.query(sql, [`%${query}%`, `%${query}%`], (err, results) => {
        if (err) throw err;
        res.render('hasil_pencarian', { query: query, results: results });
    });
});

app.get('/lupasandi', (req, res) => {
    res.render('lupasandi', { pesan: null, tipe: null });
});

app.post('/proses-lupa-sandi', (req, res) => {
    // Ambil data dari name attribute di HTML kamu
    const { username, email, passwordBaru, konfirmasiPassword } = req.body;

    // 1. Validasi kecocokan password di sisi server
    if (passwordBaru !== konfirmasiPassword) {
        // Jika tidak cocok, balikkan ke halaman lupa sandi dengan pesan error
        return res.render('lupasandi', { 
            pesan: "Konfirmasi password baru tidak cocok!", 
            tipe: "error" 
        });
    }

    // 2. Cek apakah Username dan Email memang ada di database
    const sqlCek = "SELECT * FROM users WHERE username = ? AND email = ?";
    db.query(sqlCek, [username, email], (err, result) => {
        if (err) throw err;

        if (result.length > 0) {
            // 3. Jika USER DITEMUKAN, langsung update password lama menjadi baru
            // Jika kamu menggunakan bcrypt, passwordBaru harus di-hash dulu di sini
            const sqlUpdate = "UPDATE users SET password = ? WHERE username = ? AND email = ?";
            
            db.query(sqlUpdate, [passwordBaru, username, email], (errUpdate, resultUpdate) => {
                if (errUpdate) throw errUpdate;
                
                // 4. SETELAH BERHASIL UPDATE, lempar ke halaman login
                // Kita kirim pesan sukses lewat redirect (bisa pakai session atau query string)
                res.redirect('/login?pesan=Sandi berhasil diperbarui, silakan login');
            });
        } else {
            // Jika username atau email salah/tidak ditemukan
            res.render('lupasandi', { 
                pesan: "Data tidak cocok! Username atau Email salah.", 
                tipe: "error" 
            });
        }
    });
});

app.get('/profil/:username', (req, res) => {
    const targetUsername = req.params.username;

    db.query("SELECT id, username, foto, bio, is_verified FROM users WHERE username = ?", [targetUsername], (err, userResult) => {
        if (err || userResult.length === 0) return res.status(404).send("User tidak ditemukan");

        const profil = userResult[0];

        const sqlBerita = "SELECT id, judul, kategori, tanggal FROM isi_berita WHERE penulis_id = ? ORDER BY tanggal DESC";
        db.query(sqlBerita, [profil.id], (err, beritaResult) => {
            if (err) throw err;

            res.render('profilPublik', { 
                profil: profil, 
                berita: beritaResult,
                user: req.session.user || null
            });
        });
    });
});

app.post('/update-foto', proteksiHalaman, upload.single('fotoProfil'), (req, res) => {
    if (!req.file) return res.redirect('/'); // Ubah ke /

    const fotoBaru = req.file.filename;
    const userId = req.session.user.id;

    const sql = "UPDATE users SET foto = ? WHERE id = ?";
    db.query(sql, [fotoBaru, userId], (err, result) => {
        if (err) throw err;
        
        req.session.user.foto = fotoBaru;
        
        // UBAH BARIS INI:
        res.redirect('/'); 
    });
});

io.on('connection', (socket) => {
    console.log('Ada user terhubung ke Socket.io ID:', socket.id);
});

// Jalankan Server
http.listen(3000, () => {
    console.log('Server sudah sukses berjalan di port http://localhost:3000');
});
